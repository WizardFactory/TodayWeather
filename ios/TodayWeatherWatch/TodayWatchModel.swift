import Foundation
import Observation
import TWWatch
import WidgetKit

@MainActor
@Observable
final class TodayWatchModel {
    private let store: WatchSnapshotStore
    private let session: WatchAppSession
    private let locationAccess: WatchLocationAccess
    private let coordinator: WatchRefreshCoordinator
    private let serverConfigured: Bool
    private var freshnessBoundaryTask: Task<Void, Never>?

    var selection: WatchPlaceSelection
    var savedPlaces: [WatchSavedPlace]
    var units: WatchUnits
    var snapshot: WatchWeatherSnapshot?
    var isRefreshing = false
    var failure: WatchAppFailureState?
    var navigationPath: [WatchAppDestination] = []
    var showPlaces = false
    var unknownPlaceNotice: String?
    var now: Date

    init(store: WatchSnapshotStore = .shared) {
        self.store = store
        self.session = WatchAppSession(store: store)
        self.locationAccess = WatchLocationAccess()
        let baseURL = WatchWeatherClient.serverURL(in: .main)
        self.serverConfigured = baseURL != nil
        let client = WatchWeatherClient(baseURL: baseURL)
        self.coordinator = WatchRefreshCoordinator(client: client, store: store)

        self.selection = session.selection
        self.savedPlaces = session.savedPlaces
        self.units = session.units
        self.snapshot = session.snapshot
        self.now = session.now
        scheduleFreshnessBoundaryCheck()
    }

    var presentation: WatchDeparturePresentation? {
        snapshot.map { WatchDepartureFormatter.format(snapshot: $0, now: now) }
    }

    var isInitialLoading: Bool {
        isRefreshing && snapshot == nil && failure == nil
    }

    /// True when the active selection is `.currentLocation` and refresh failed,
    /// so any displayed cached snapshot explicitly labels the last resolved area as a previous location.
    var showsPreviousLocationLabel: Bool {
        selection.isCurrentLocation && failure != nil && snapshot != nil
    }

    func startIfNeeded() async {
        guard session.consumeStartupRefreshEligibility() else { return }
        await refresh()
    }

    func handleURL(_ url: URL) {
        guard let route = WatchRoute(url: url) else { return }
        let shouldRefresh = session.handleRoute(route)
        syncFromSession()
        scheduleFreshnessBoundaryCheck()
        if shouldRefresh {
            WidgetCenter.shared.reloadAllTimelines()
            Task { await refresh() }
        }
    }

    func handleScenePhaseActive() {
        let shouldRefresh = session.sceneDidBecomeActive()
        syncFromSession()
        scheduleFreshnessBoundaryCheck()
        if shouldRefresh && !isRefreshing {
            Task { await refresh() }
        }
    }

    func selectPlace(_ newSelection: WatchPlaceSelection) {
        session.selectPlace(newSelection)
        syncFromSession()
        scheduleFreshnessBoundaryCheck()
        WidgetCenter.shared.reloadAllTimelines()
        Task { await refresh() }
    }

    func refresh() async {
        let token = session.beginRefreshToken()
        session.now = Date()
        session.savedPlaces = store.savedPlaces()
        session.units = store.units()
        session.failure = nil
        syncFromSession()

        defer {
            session.finishRefreshToken(token)
            syncFromSession()
            scheduleFreshnessBoundaryCheck()
        }

        let targetSelection = session.selection
        let targetUnits = session.units

        var resolvedCoordinate: WatchCoordinate? = targetSelection.savedCoordinate
        if targetSelection.isCurrentLocation {
            let fixResult = await locationAccess.requestCurrentCoordinate()
            switch fixResult {
            case .success(let coordinate):
                resolvedCoordinate = coordinate
            case .failure(let error):
                guard session.isCurrentRefreshToken(token), session.selection == targetSelection else { return }
                session.failure = WatchAppFailureState.from(error)
                return
            }
        }

        guard serverConfigured else {
            guard session.isCurrentRefreshToken(token), session.selection == targetSelection else { return }
            session.failure = .unconfiguredServer
            return
        }

        let expectedIdentity = targetSelection.requestIdentity(resolvedFix: resolvedCoordinate, units: targetUnits)
        do {
            let result = try await coordinator.refresh(
                selection: targetSelection,
                coordinate: resolvedCoordinate,
                units: targetUnits
            )
            guard let fresh = result,
                  session.shouldApplySnapshot(
                    fresh,
                    expectedSelection: targetSelection,
                    expectedUnits: targetUnits,
                    expectedIdentity: expectedIdentity,
                    token: token
                  ) else {
                return
            }
            session.snapshot = fresh
            session.now = Date()
            session.failure = nil
            WidgetCenter.shared.reloadAllTimelines()
        } catch let error as WatchWeatherClientError {
            guard session.isCurrentRefreshToken(token), session.selection == targetSelection else { return }
            switch error {
            case .missingServerURL:
                session.failure = .unconfiguredServer
            default:
                session.failure = .networkUnavailable
            }
        } catch {
            guard session.isCurrentRefreshToken(token), session.selection == targetSelection else { return }
            session.failure = .networkUnavailable
        }
    }

    private func scheduleFreshnessBoundaryCheck() {
        freshnessBoundaryTask?.cancel()
        freshnessBoundaryTask = nil
        guard let nextTransition = session.nextFreshnessTransition else { return }
        let delay = max(0.25, nextTransition.timeIntervalSince(now))
        freshnessBoundaryTask = Task { @MainActor [weak self] in
            guard (try? await Task.sleep(for: .seconds(delay))) != nil, !Task.isCancelled else { return }
            guard let self else { return }
            self.session.recheckFreshness()
            self.syncFromSession()
            self.scheduleFreshnessBoundaryCheck()
        }
    }

    private func syncFromSession() {
        selection = session.selection
        savedPlaces = session.savedPlaces
        units = session.units
        snapshot = session.snapshot
        isRefreshing = session.isRefreshing
        failure = session.failure
        navigationPath = session.navigationPath
        showPlaces = session.showPlaces
        unknownPlaceNotice = session.unknownPlaceNotice
        now = session.now
    }
}
