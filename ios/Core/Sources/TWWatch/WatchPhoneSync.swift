import Foundation

/// A phone saved place reduced to the fields the Watch catalog needs.
///
/// The phone computes `id` with its widget identity rule (`WidgetSharing.id`: a hash of the address,
/// or the place key when the address is empty, plus the name), so reordering the list, editing other
/// places or acquiring coordinates never changes it. Before sending, `WatchPlaceIdentityRegistry`
/// replaces it with the persistent Watch identity, which also survives address and name edits.
public struct WatchPhonePlace: Equatable, Sendable {
    public let id: String
    public let name: String?
    public let address: String?
    public let lat: Double?
    public let long: Double?
    public let isCurrentPosition: Bool
    public let isDisabled: Bool

    public init(
        id: String,
        name: String?,
        address: String?,
        lat: Double?,
        long: Double?,
        isCurrentPosition: Bool,
        isDisabled: Bool
    ) {
        self.id = id
        self.name = name
        self.address = address
        self.lat = lat
        self.long = long
        self.isCurrentPosition = isCurrentPosition
        self.isDisabled = isDisabled
    }
}

/// Catalog rules shared by the phone sender and the Watch receiver.
public enum WatchSyncCatalog {
    /// Name shown when a synced place has neither a name nor an address.
    public static let fallbackName = "저장된 장소"

    /// Phone places that the Watch can request on its own: enabled, not the phone's current position,
    /// with finite in-range coordinates. The first entry wins when two share an identifier.
    public static func savedPlaces(from places: [WatchPhonePlace]) -> [WatchSavedPlace] {
        let candidates = places.compactMap { place -> WatchSavedPlace? in
            guard !place.isDisabled, !place.isCurrentPosition else { return nil }
            let name = [place.name, place.address]
                .compactMap { $0?.trimmingCharacters(in: .whitespacesAndNewlines) }
                .first { !$0.isEmpty } ?? fallbackName
            return WatchSavedPlace(
                id: place.id,
                name: name,
                lat: place.lat,
                long: place.long,
                address: place.address.flatMap { $0.isEmpty ? nil : $0 }
            )
        }
        return sanitized(candidates)
    }

    /// Drops entries with an empty identifier or without finite in-range coordinates, and repeated
    /// identifiers after the first. Order is preserved.
    public static func sanitized(_ places: [WatchSavedPlace]) -> [WatchSavedPlace] {
        var seen = Set<String>()
        var result: [WatchSavedPlace] = []
        for place in places {
            let id = place.id.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !id.isEmpty, id != WatchPlaceSelection.currentLocationID,
                  let lat = place.lat, let long = place.long,
                  isValidCoordinate(lat: lat, long: long),
                  seen.insert(id).inserted else {
                continue
            }
            let trimmedName = place.name.trimmingCharacters(in: .whitespacesAndNewlines)
            result.append(WatchSavedPlace(
                id: id,
                name: trimmedName.isEmpty ? fallbackName : trimmedName,
                lat: lat,
                long: long,
                address: place.address.flatMap { $0.isEmpty ? nil : $0 }
            ))
        }
        return result
    }

    public static func isValidCoordinate(lat: Double, long: Double) -> Bool {
        lat.isFinite && long.isFinite && (-90...90).contains(lat) && (-180...180).contains(long)
    }

    /// Units whose six values are all non-empty, otherwise `nil` (the Watch keeps its own units).
    public static func sanitized(_ units: WatchUnits?) -> WatchUnits? {
        guard let units else { return nil }
        let values = units.queryPairs.map { $0.1.trimmingCharacters(in: .whitespacesAndNewlines) }
        return values.allSatisfy { !$0.isEmpty } ? units : nil
    }
}

/// Phone-side persistent Watch identities for saved places.
///
/// The phone's widget identity (`WidgetSharing.id`) hashes the address and name, so editing either
/// changes it. The registry keeps the identifier the Watch already knows across such edits:
/// 1. a place whose phone identity is registered keeps its Watch identity (reorders, coordinate edits);
/// 2. otherwise, when exactly one registered place disappeared in this update at the same coordinates
///    (within `coordinateTolerance` degrees) and no other new place matches it, the place is that one
///    with an edited address or name, and keeps its Watch identity under the new phone identity;
/// 3. anything else is a new place: it gets its phone identity, or a fresh identifier when that one is
///    in use or retired.
///
/// A Watch identity that leaves the catalog (deleted, disabled, lost its coordinates) is retired for
/// good: a Watch still selecting it keeps reporting the place as removed, and no later place, even one
/// with the same name and address, is ever given it.
public struct WatchPlaceIdentityRegistry: Codable, Equatable, Sendable {
    public struct Entry: Codable, Equatable, Sendable {
        public let watchID: String
        public let phoneID: String
        public let lat: Double
        public let long: Double

        public init(watchID: String, phoneID: String, lat: Double, long: Double) {
            self.watchID = watchID
            self.phoneID = phoneID
            self.lat = lat
            self.long = long
        }
    }

    /// Coordinates closer than this (degrees, about 1 m) identify the same edited place.
    public static let coordinateTolerance = 1e-5

    /// The currently synced places in catalog order.
    public private(set) var entries: [Entry]
    /// Watch identities that left the catalog; never assigned again.
    public private(set) var retiredIDs: Set<String>

    public init(entries: [Entry] = [], retiredIDs: Set<String> = []) {
        self.entries = entries
        self.retiredIDs = retiredIDs
    }

    private enum CodingKeys: String, CodingKey {
        case entries, retiredIDs
    }

    public init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        entries = try container.decode([Entry].self, forKey: .entries)
        retiredIDs = try container.decodeIfPresent(Set<String>.self, forKey: .retiredIDs) ?? []
    }

    /// Replaces the identifier of each syncable place (enabled, not the current position, finite
    /// in-range coordinates; the first of a repeated phone identity) with its persistent Watch identity
    /// and records the result. Places that cannot be synced are dropped and forgotten.
    public mutating func assign(
        _ places: [WatchPhonePlace],
        makeID: () -> String = { "w-" + UUID().uuidString.lowercased() }
    ) -> [WatchPhonePlace] {
        var seenPhoneIDs = Set<String>()
        let syncable = places.filter { place in
            guard !place.isDisabled, !place.isCurrentPosition,
                  let lat = place.lat, let long = place.long,
                  WatchSyncCatalog.isValidCoordinate(lat: lat, long: long) else { return false }
            return seenPhoneIDs.insert(place.id).inserted
        }

        let prior = entries
        var claimed = Set<Int>()
        var watchIDs = [String?](repeating: nil, count: syncable.count)

        // 1. Same phone identity.
        for (index, place) in syncable.enumerated() {
            if let match = prior.indices.first(where: { !claimed.contains($0) && prior[$0].phoneID == place.id }) {
                claimed.insert(match)
                watchIDs[index] = prior[match].watchID
            }
        }

        // 2. An address/name edit: one disappeared entry and one new place at the same coordinates.
        func sameCoordinates(_ entry: Entry, _ place: WatchPhonePlace) -> Bool {
            guard let lat = place.lat, let long = place.long else { return false }
            return abs(entry.lat - lat) <= Self.coordinateTolerance && abs(entry.long - long) <= Self.coordinateTolerance
        }
        let unmatched = syncable.indices.filter { watchIDs[$0] == nil }
        for index in unmatched {
            let candidates = prior.indices.filter { !claimed.contains($0) && sameCoordinates(prior[$0], syncable[index]) }
            guard candidates.count == 1, let candidate = candidates.first else { continue }
            let rivals = unmatched.filter { watchIDs[$0] == nil && sameCoordinates(prior[candidate], syncable[$0]) }
            guard rivals == [index] else { continue }
            claimed.insert(candidate)
            watchIDs[index] = prior[candidate].watchID
        }

        // 3. New places.
        var used = retiredIDs.union(prior.map(\.watchID)).union(watchIDs.compactMap { $0 })
        for index in syncable.indices where watchIDs[index] == nil {
            var id = syncable[index].id
            while used.contains(id) { id = makeID() }
            used.insert(id)
            watchIDs[index] = id
        }

        var nextEntries: [Entry] = []
        var result: [WatchPhonePlace] = []
        for (index, place) in syncable.enumerated() {
            let watchID = watchIDs[index] ?? place.id
            nextEntries.append(Entry(watchID: watchID, phoneID: place.id, lat: place.lat ?? 0, long: place.long ?? 0))
            result.append(WatchPhonePlace(
                id: watchID,
                name: place.name,
                address: place.address,
                lat: place.lat,
                long: place.long,
                isCurrentPosition: place.isCurrentPosition,
                isDisabled: place.isDisabled
            ))
        }
        let kept = Set(nextEntries.map(\.watchID))
        retiredIDs.formUnion(prior.map(\.watchID).filter { !kept.contains($0) })
        entries = nextEntries
        return result
    }
}

public enum WatchSyncDecodeError: Error, Equatable, Sendable {
    case missingPayload
    case malformedPayload
    case unsupportedSchema(Int)
}

/// Property-list envelope carried by WatchConnectivity (`updateApplicationContext`, `transferUserInfo`
/// or `sendMessage`). The JSON payload travels as `Data`; the schema version travels beside it so a
/// Watch can reject a future schema without decoding an incompatible body.
public enum WatchSyncEnvelope {
    public static let payloadKey = "tw.watch.settings"
    public static let schemaKey = "tw.watch.schema"
    public static let revisionKey = "tw.watch.revision"

    public static func encode(_ payload: WatchSettingsSyncPayload) throws -> [String: Any] {
        let data = try JSONEncoder().encode(payload)
        return [
            payloadKey: data,
            schemaKey: payload.schemaVersion,
            revisionKey: NSNumber(value: payload.revision),
        ]
    }

    public static func containsPayload(_ message: [String: Any]) -> Bool {
        message[payloadKey] != nil || message[schemaKey] != nil
    }

    /// Decodes, version-checks and sanitizes a received envelope.
    public static func decode(_ message: [String: Any]) -> Result<WatchSettingsSyncPayload, WatchSyncDecodeError> {
        if let schema = (message[schemaKey] as? NSNumber)?.intValue,
           schema > WatchSettingsSyncPayload.currentSchemaVersion || schema < WatchSettingsSyncPayload.minimumSchemaVersion {
            return .failure(.unsupportedSchema(schema))
        }
        guard let data = message[payloadKey] as? Data else {
            return .failure(.missingPayload)
        }
        let decoded: WatchSettingsSyncPayload
        do {
            decoded = try JSONDecoder().decode(WatchSettingsSyncPayload.self, from: data)
        } catch {
            return .failure(.malformedPayload)
        }
        guard decoded.isSupportedSchema else {
            return .failure(.unsupportedSchema(decoded.schemaVersion))
        }
        return .success(WatchSettingsSyncPayload(
            schemaVersion: decoded.schemaVersion,
            revision: decoded.revision,
            updatedAt: decoded.updatedAt,
            units: WatchSyncCatalog.sanitized(decoded.units),
            savedPlaces: WatchSyncCatalog.sanitized(decoded.savedPlaces)
        ))
    }
}

/// What applying an accepted catalog changed on the Watch.
public struct WatchSyncChange: Equatable, Sendable {
    public let unitsChanged: Bool
    public let catalogChanged: Bool
    /// The Watch-selected saved place is no longer in the catalog. The selection itself is kept so the
    /// Watch shows an explicit recovery state instead of silently switching places.
    public let selectionRemoved: Bool
    /// The Watch-selected saved place is still present with updated request data (for example newly
    /// acquired coordinates); its identity is unchanged.
    public let selectionUpdated: Bool
    /// Places removed or edited by this catalog; their cached snapshots were discarded.
    public let invalidatedPlaceIDs: [String]

    public init(
        unitsChanged: Bool,
        catalogChanged: Bool,
        selectionRemoved: Bool,
        selectionUpdated: Bool,
        invalidatedPlaceIDs: [String]
    ) {
        self.unitsChanged = unitsChanged
        self.catalogChanged = catalogChanged
        self.selectionRemoved = selectionRemoved
        self.selectionUpdated = selectionUpdated
        self.invalidatedPlaceIDs = invalidatedPlaceIDs
    }
}

public enum WatchSyncApplyOutcome: Equatable, Sendable {
    case applied(WatchSyncChange)
    /// Not newer than the last applied `(revision, updatedAt)`: a replay, duplicate or out-of-order delivery.
    case rejectedStale(appliedRevision: UInt64)
    case rejectedUnsupportedSchema(Int)
    case lockUnavailable

    public var isApplied: Bool {
        if case .applied = self { return true }
        return false
    }
}

public enum WatchSyncReceiveResult: Equatable, Sendable {
    /// The message carries no TodayWeather settings envelope.
    case notSyncMessage
    case decodeFailed(WatchSyncDecodeError)
    case processed(WatchSyncApplyOutcome)

    public var applied: Bool {
        if case .processed(let outcome) = self { return outcome.isApplied }
        return false
    }
}

/// Watch-side entry point for every WatchConnectivity delivery path.
public enum WatchPhoneSyncInbox {
    public static func receive(_ message: [String: Any], store: WatchSnapshotStore) -> WatchSyncReceiveResult {
        guard WatchSyncEnvelope.containsPayload(message) else { return .notSyncMessage }
        switch WatchSyncEnvelope.decode(message) {
        case .failure(let error):
            return .decodeFailed(error)
        case .success(let payload):
            return .processed(store.applyPhoneSyncResult(payload))
        }
    }
}
