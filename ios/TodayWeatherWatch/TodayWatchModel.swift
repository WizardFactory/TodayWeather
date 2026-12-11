import Foundation
import Network
import TWWatch
import WidgetKit

/// Watch app runtime container wiring `WatchLocationAccess`, `WidgetCenter`, `Bundle.main`, the phone
/// settings receiver and connectivity monitoring into the single-source-of-truth `WatchAppSession`.
@MainActor
final class TodayWatchModel {
    let session: WatchAppSession
    private let locationAccess: WatchLocationAccess
    private let phoneSync: WatchPhoneSyncReceiver
    private let pathMonitor = NWPathMonitor()
    private var networkSatisfied = true

    init(store: WatchSnapshotStore = .shared) {
        #if DEBUG
        if let message = WatchCaptureLaunch.catalogMessage() {
            _ = WatchPhoneSyncInbox.receive(message, store: store)
        }
        #endif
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

        phoneSync = WatchPhoneSyncReceiver(store: store) {
            WidgetCenter.shared.reloadAllTimelines()
        }

        locationAccess.onLateAuthorizationGranted = { [weak session] in
            _ = session?.handleLateLocationAuthorizationGranted()
        }

        phoneSync.activate()
        startConnectivityMonitoring()
    }

    /// Retries a refresh that failed for lack of network as soon as a path is available again,
    /// keeping the selected place and the metric being viewed.
    private func startConnectivityMonitoring() {
        pathMonitor.pathUpdateHandler = { [weak self] path in
            let satisfied = path.status == .satisfied
            Task { @MainActor [weak self] in
                self?.networkChanged(satisfied: satisfied)
            }
        }
        pathMonitor.start(queue: DispatchQueue(label: "net.wizardfactory.todayweather.watch.network"))
    }

    private func networkChanged(satisfied: Bool) {
        let restored = satisfied && !networkSatisfied
        networkSatisfied = satisfied
        if restored {
            session.handleConnectivityRestored()
        }
    }
}
