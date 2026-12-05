import Foundation
import Observation
import TWWatch
import WidgetKit

enum WatchFailureState: Equatable, Sendable {
    case locationDenied
    case locationRestricted
    case locationServicesDisabled
    case locationNoFix
    case unconfiguredServer
    case networkUnavailable

    var title: String {
        switch self {
        case .locationDenied: "위치 권한 거부"
        case .locationRestricted: "위치 접근 제한"
        case .locationServicesDisabled: "위치 서비스 꺼짐"
        case .locationNoFix: "현재 위치 확인 불가"
        case .unconfiguredServer: "서버 설정 필요"
        case .networkUnavailable: "날씨 불러오기 실패"
        }
    }

    var detail: String {
        switch self {
        case .locationDenied:
            "시계 설정 > 개인정보 보호 및 보안 > 위치 서비스에서 오늘날씨의 위치 권한을 허용하거나 저장된 장소를 선택하세요."
        case .locationRestricted:
            "기기 제한으로 현재 위치를 사용할 수 없습니다. 저장된 장소를 선택하세요."
        case .locationServicesDisabled:
            "Apple Watch 설정에서 위치 서비스를 켠 뒤 다시 시도하거나 저장된 장소를 선택하세요."
        case .locationNoFix:
            "현재 위치 신호를 받지 못했습니다. 잠시 후 다시 시도하거나 저장된 장소를 선택하세요."
        case .unconfiguredServer:
            "날씨 서버 주소가 구성되지 않았습니다. 빌드 설정을 확인하세요."
        case .networkUnavailable:
            "연결 상태를 확인한 뒤 다시 시도하세요."
        }
    }
}

@MainActor
@Observable
final class TodayWatchModel {
    private let store: WatchSnapshotStore
    private let locationAccess: WatchLocationAccess
    private let coordinator: WatchRefreshCoordinator
    private let serverConfigured: Bool

    var selection: WatchPlaceSelection
    var savedPlaces: [WatchSavedPlace]
    var units: WatchUnits
    var snapshot: WatchWeatherSnapshot?
    var isRefreshing = false
    var failure: WatchFailureState?
    var activeRoute: WatchRoute?
    var now: Date = Date()

    init(store: WatchSnapshotStore = .shared) {
        self.store = store
        self.locationAccess = WatchLocationAccess()
        let baseURL = WatchWeatherClient.serverURL(in: .main)
        self.serverConfigured = baseURL != nil
        let client = WatchWeatherClient(baseURL: baseURL)
        self.coordinator = WatchRefreshCoordinator(client: client, store: store)

        let initialSelection = store.selectedPlace()
        self.selection = initialSelection
        self.savedPlaces = store.savedPlaces()
        self.units = store.units()
        self.snapshot = store.snapshot(for: initialSelection.id)
    }

    var presentation: WatchDeparturePresentation? {
        snapshot.map { WatchDepartureFormatter.format(snapshot: $0, now: now) }
    }

    var isInitialLoading: Bool {
        isRefreshing && snapshot == nil && failure == nil
    }

    /// True when the active selection is `.currentLocation` and refresh failed,
    /// so any displayed cached snapshot must explicitly label the last resolved area as a previous location.
    var showsPreviousLocationLabel: Bool {
        selection.isCurrentLocation && failure != nil && snapshot != nil
    }

    func handleURL(_ url: URL) {
        guard let route = WatchRoute(url: url) else { return }
        activeRoute = route
        let target: WatchPlaceSelection
        if route.placeID == WatchPlaceSelection.currentLocationID {
            target = .currentLocation
        } else if let saved = savedPlaces.first(where: { $0.id == route.placeID }) {
            target = saved.selection
        } else if let cached = store.snapshot(for: route.placeID) {
            target = cached.selection
        } else {
            target = selection
        }
        selectPlace(target)
    }

    func selectPlace(_ newSelection: WatchPlaceSelection) {
        selection = newSelection
        store.saveSelectedPlace(newSelection)
        snapshot = store.snapshot(for: newSelection.id)
        failure = nil
        now = Date()
        WidgetCenter.shared.reloadAllTimelines()
        Task { await refresh() }
    }

    func refresh() async {
        now = Date()
        savedPlaces = store.savedPlaces()
        units = store.units()
        isRefreshing = true
        failure = nil
        defer { isRefreshing = false }

        let targetSelection = selection
        let targetUnits = units

        var resolvedCoordinate: WatchCoordinate? = targetSelection.savedCoordinate
        if targetSelection.isCurrentLocation {
            let fixResult = await locationAccess.requestCurrentCoordinate()
            switch fixResult {
            case .success(let coordinate):
                resolvedCoordinate = coordinate
            case .failure(let error):
                guard selection == targetSelection else { return }
                failure = mapLocationError(error)
                return
            }
        }

        guard serverConfigured else {
            guard selection == targetSelection else { return }
            failure = .unconfiguredServer
            return
        }

        do {
            let fresh = try await coordinator.refresh(
                selection: targetSelection,
                coordinate: resolvedCoordinate,
                units: targetUnits
            )
            guard selection == targetSelection, units == targetUnits else { return }
            snapshot = fresh
            now = Date()
            failure = nil
            WidgetCenter.shared.reloadAllTimelines()
        } catch let error as WatchWeatherClientError {
            guard selection == targetSelection else { return }
            switch error {
            case .missingServerURL:
                failure = .unconfiguredServer
            default:
                failure = .networkUnavailable
            }
        } catch {
            guard selection == targetSelection else { return }
            failure = .networkUnavailable
        }
    }

    private func mapLocationError(_ error: WatchLocationError) -> WatchFailureState {
        switch error {
        case .denied: .locationDenied
        case .restricted: .locationRestricted
        case .servicesDisabled: .locationServicesDisabled
        case .noFix: .locationNoFix
        }
    }
}
