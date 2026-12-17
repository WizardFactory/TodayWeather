import Foundation
import TWModel

/// Local navigation identity for one saved-row lifetime. Slot ownership is independent of the row's index.
public struct PushPlace: Hashable, Sendable {
    public let key: String
    var owner: String
    public var slot: Int?
    public var movingVersion: String?

    public static func validKey(_ value: String?) -> Bool {
        guard let value else { return false }
        return value.utf8.count == 32 && value.utf8.allSatisfy { (48...57).contains($0) || (97...102).contains($0) }
    }

    static func newKey() -> String { UUID().uuidString.lowercased().replacingOccurrences(of: "-", with: "") }

    static func owner(_ place: Place) -> String {
        if place.currentPosition { return "current" }
        let name = place.name ?? "", address = place.address ?? ""
        return "\(name.utf8.count):\(name)\(address)"
    }

    init(_ place: Place) {
        key = Self.newKey()
        owner = Self.owner(place)
        movingVersion = place.currentPosition ? Self.newKey() : nil
    }

    init?(json: JSONValue) {
        guard let key = json["placeKey"]?.stringValue, Self.validKey(key),
              let owner = json["owner"]?.stringValue else { return nil }
        self.key = key
        self.owner = owner
        slot = PushRecords.integer(json["slot"])
        movingVersion = json["currentLocationVersion"]?.stringValue
        if json["slot"] != nil && slot == nil || json["currentLocationVersion"] != nil && !Self.validKey(movingVersion) { return nil }
    }

    var json: JSONValue {
        var value = JSONObject([("placeKey", .string(key)), ("owner", .string(owner))])
        if let slot { value["slot"] = .number(slot) }
        if let movingVersion { value["currentLocationVersion"] = .string(movingVersion) }
        return .object(value)
    }
}

extension AppState {
    /// Initialize at migration completion before any registration repair can overwrite legacy identity evidence.
    public mutating func restorePushPlaces() {
        // Earlier builds could reserve a retired local-only slot despite having no deletion credential.
        if !push.hasDeletionCredential {
            pendingPushDeletes.formIntersection(push.records.compactMap(PushRecords.cityIndex))
        }
        if let rows = pushPlaces, rows.count == places.count,
           Set(rows.map(\.key)).count == rows.count,
           Set(rows.compactMap(\.slot)).count == rows.compactMap(\.slot).count,
           zip(places, rows).allSatisfy({ place, row in
               row.owner == PushPlace.owner(place) &&
               (place.currentPosition ? PushPlace.validKey(row.movingVersion) && (row.slot == nil || row.slot == 0)
                : row.movingVersion == nil && (row.slot.map { $0 > 0 } ?? true)) &&
               (row.slot.map { !pendingPushDeletes.contains($0) } ?? true)
           }) { return }
        var rows = places.map(PushPlace.init)
        let groups = Dictionary(grouping: push.records) { PushRecords.cityIndex($0) }
        var candidates: [Int: [Int]] = [:]
        for (slot, records) in groups {
            guard let slot, slot >= 0, !pendingPushDeletes.contains(slot) else { continue }
            let matched = records.map { record in places.indices.filter { legacyRecord(record, matches: places[$0]) } }
            guard let row = matched.first?.only,
                  matched.allSatisfy({ $0.only == row }),
                  places[row].currentPosition == (slot == 0) else { continue }
            candidates[row, default: []].append(slot)
        }
        for (row, slots) in candidates { rows[row].slot = slots.only }
        pushPlaces = rows
    }

    /// Reconcile rows in the same write as the place change. Duplicate identities are deliberately left unbound.
    mutating func followPushPlaces(from previous: AppState) {
        guard let old = previous.pushPlaces, previous.places != places else { return }
        let indexByOwner = Dictionary(grouping: old.indices) { old[$0].owner }
        let newOwners = Dictionary(grouping: places.indices) { PushPlace.owner(places[$0]) }
        var retained: Set<String> = []
        pushPlaces = places.map { place in
            let owner = PushPlace.owner(place)
            guard newOwners[owner]?.only != nil, let index = indexByOwner[owner]?.only else { return PushPlace(place) }
            var row = old[index]
            retained.insert(row.key)
            if place.currentPosition {
                if place.location != previous.places[index].location || place.disable != previous.places[index].disable {
                    row.movingVersion = PushPlace.newKey()
                }
                if place.disable && !previous.places[index].disable, let slot = row.slot {
                    retirePushSlot(slot)
                    row.slot = nil
                }
            }
            return row
        }
        for row in old where !retained.contains(row.key) {
            if let slot = row.slot { retirePushSlot(slot) }
        }
    }

    /// The editor may explicitly remove ambiguous legacy current-location settings before establishing slot zero.
    public mutating func retireUnboundCurrentPushSlot(editorKey: String?) {
        guard let row = pushPlaces?.first, row.key == editorKey, row.slot == nil,
              places.first?.currentPosition == true, places.first?.disable == false,
              !pendingPushDeletes.contains(0), push.records.contains(where: { PushRecords.cityIndex($0) == 0 }) else { return }
        retirePushSlot(0)
    }

    private mutating func retirePushSlot(_ slot: Int) {
        if push.hasDeletionCredential { pendingPushDeletes.insert(slot) }
        push.records.removeAll { PushRecords.cityIndex($0) == slot }
    }

    public func pushSlot(for index: Int) -> Int? {
        guard let pushPlaces else { return index }
        return pushPlaces.indices.contains(index) ? pushPlaces[index].slot : nil
    }

    /// Allocate during explicit enrollment, keeping unknown and pending server slots reserved.
    public mutating func bindPushSlot(for index: Int) -> Int? {
        guard places.indices.contains(index) else { return nil }
        guard pushPlaces != nil else { return index }
        if let slot = pushSlot(for: index) { return slot }
        let reserved = pendingPushDeletes.union(push.records.compactMap(PushRecords.cityIndex))
            .union(pushPlaces?.compactMap(\.slot) ?? [])
        let slot: Int
        if places[index].currentPosition {
            guard !reserved.contains(0) else { return nil }
            slot = 0
        } else {
            slot = (1...(reserved.count + 1)).first { !reserved.contains($0) }!
        }
        pushPlaces?[index].slot = slot
        return slot
    }

    public var pushIdentities: [Int: PushPlace]? {
        pushPlaces.map { rows in Dictionary(uniqueKeysWithValues: rows.compactMap { row in row.slot.map { ($0, row) } }) }
    }

    public func editablePushRecords(for index: Int) -> [JSONObject] {
        guard let slot = pushSlot(for: index) else { return [] }
        return push.records.filter { PushRecords.cityIndex($0) == slot }.map {
            $0.setting("cityIndex", .number(index))
        }
    }
}

private extension Array {
    var only: Element? { count == 1 ? first : nil }
}

private func legacyRecord(_ record: JSONObject, matches place: Place) -> Bool {
    guard !place.disable, let info = CordovaMigration.simpleCityInfo(place) else { return false }
    func normalized(_ text: String?) -> String? {
        text?.split(whereSeparator: \.isWhitespace).joined(separator: " ").lowercased()
    }
    if let name = record["name"], !name.isNull {
        guard let text = name.stringValue, normalized(text) == normalized(info["name"]?.stringValue) else { return false }
    }
    var evidence = false
    if let town = record["town"], !town.isNull {
        guard let supplied = town.objectValue,
              let first = normalized(supplied["first"]?.stringValue), !first.isEmpty else { return false }
        for field in ["first", "second", "third"] where supplied[field] != nil {
            guard let text = supplied[field]?.stringValue,
                  normalized(text) == normalized(info["town"]?[field]?.stringValue) else { return false }
        }
        evidence = true
    }
    if let location = record["location"], !location.isNull {
        guard let lat = location["lat"]?.numberValue?.double, let lon = location["long"]?.numberValue?.double,
              let point = place.location, abs(lat - point.lat) < 0.000001, abs(lon - point.long) < 0.000001 else { return false }
        evidence = true
    }
    return evidence
}

extension PushState {
    public var hasDeletionCredential: Bool {
        fcmToken?.isEmpty == false || registrationId?.isEmpty == false
    }
}
