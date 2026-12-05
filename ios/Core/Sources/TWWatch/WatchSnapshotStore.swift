import Foundation

/// Watch-local persistence shared strictly between the Watch app and its WidgetKit extension.
///
/// Uses isolated `watch.v1.*` keys in App Group `group.net.wizardfactory.todayweather` so iPhone
/// `nativeWidget.*` keys in `WidgetStore` are never read, altered, or deleted.
/// Intentionally contains zero phone-visit (`WidgetVisit` / 120-hour) checks.
public final class WatchSnapshotStore: @unchecked Sendable {
    public static let appGroupID = "group.net.wizardfactory.todayweather"

    private enum Keys {
        static let selection = "watch.v1.selection"
        static let units = "watch.v1.units"
        static let savedPlaces = "watch.v1.savedPlaces"
        static let syncUpdatedAt = "watch.v1.syncUpdatedAt"
        static func snapshot(_ placeID: String) -> String { "watch.v1.snapshot.\(placeID)" }
    }

    public static var shared: WatchSnapshotStore {
        WatchSnapshotStore(defaults: UserDefaults(suiteName: appGroupID) ?? .standard)
    }

    private let defaults: UserDefaults
    private let lock = NSLock()

    public init(defaults: UserDefaults) {
        self.defaults = defaults
    }

    public func selectedPlace() -> WatchPlaceSelection {
        lock.withLock {
            read(WatchPlaceSelection.self, key: Keys.selection) ?? .currentLocation
        }
    }

    public func saveSelectedPlace(_ selection: WatchPlaceSelection) {
        lock.withLock {
            write(selection, key: Keys.selection)
        }
    }

    public func units() -> WatchUnits {
        lock.withLock {
            read(WatchUnits.self, key: Keys.units) ?? .mobileDefault
        }
    }

    public func saveUnits(_ units: WatchUnits) {
        lock.withLock {
            write(units, key: Keys.units)
        }
    }

    public func savedPlaces() -> [WatchSavedPlace] {
        lock.withLock {
            read([WatchSavedPlace].self, key: Keys.savedPlaces) ?? []
        }
    }

    /// Applies an optional versioned phone sync payload to seed saved places and units.
    /// Never overrides the Watch's active `selectedPlace()`.
    public func applyPhoneSync(_ payload: WatchSettingsSyncPayload) {
        lock.withLock {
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
        lock.withLock {
            read(WatchWeatherSnapshot.self, key: Keys.snapshot(placeID))
        }
    }

    public func saveSnapshot(_ snapshot: WatchWeatherSnapshot) {
        lock.withLock {
            write(snapshot, key: Keys.snapshot(snapshot.placeID))
        }
    }

    public func clearSnapshot(for placeID: String) {
        lock.withLock {
            defaults.removeObject(forKey: Keys.snapshot(placeID))
        }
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
