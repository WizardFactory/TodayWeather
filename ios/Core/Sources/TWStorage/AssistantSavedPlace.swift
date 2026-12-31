import CryptoKit
import Foundation

extension AppState {
    /// Shortcuts may persist the entity ID. Derive it from the row lifetime key without sharing that key.
    public static func assistantEntityID(for key: String) -> String {
        SHA256.hash(data: Data(("todayweather-assistant-saved:" + key).utf8))
            .map { String(format: "%02x", $0) }.joined()
    }

    /// Resolve against restored row identities only. Legacy, replaced, ambiguous and invalid rows need re-selection.
    public func assistantSavedPlace(key: String) -> Place? {
        guard migration != nil, let rows = pushPlaces, rows.count == places.count,
              Set(rows.map(\.key)).count == rows.count else { return nil }
        guard let index = rows.firstIndex(where: { Self.assistantEntityID(for: $0.key) == key }) else { return nil }
        let place = places[index]
        let owner = PushPlace.owner(place)
        guard PushPlace.validKey(rows[index].key), !place.currentPosition, !place.disable,
              rows[index].owner == owner, rows[index].movingVersion == nil,
              places.filter({ PushPlace.owner($0) == owner }).count == 1,
              let point = place.location, point.lat.isFinite, point.long.isFinite,
              abs(point.lat) <= 90, abs(point.long) <= 180 else { return nil }
        return place
    }
}
