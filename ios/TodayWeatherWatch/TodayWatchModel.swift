import Foundation
import TWWatch
import WidgetKit

/// Watch app runtime container wiring `WatchLocationAccess`, `WidgetCenter`, and `Bundle.main`
/// into the single-source-of-truth `WatchAppSession`.
@MainActor
final class TodayWatchModel {
    let session: WatchAppSession
    private let locationAccess: WatchLocationAccess

    init(store: WatchSnapshotStore = .shared) {
        let locationAccess = WatchLocationAccess()
        self.locationAccess = locationAccess

        let baseURL = WatchWeatherClient.serverURL(in: .main)
        let client = WatchWeatherClient(baseURL: baseURL)
        let coordinator = WatchRefreshCoordinator(client: client, store: store)

        let session = WatchAppSession(
            store: store,
            locationProvider: { await locationAccess.requestCurrentCoordinate() },
            coordinator: coordinator,
            serverConfigured: baseURL != nil,
            onReloadWidgets: { WidgetCenter.shared.reloadAllTimelines() }
        )
        self.session = session

        locationAccess.onLateAuthorizationGranted = { [weak session] in
            _ = session?.handleLateLocationAuthorizationGranted()
        }
    }
}
