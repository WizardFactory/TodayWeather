import Foundation

public enum WatchAppDestination: Hashable, Sendable {
    case rain
    case air
}

public enum WatchAppFailureState: Equatable, Sendable {
    case locationDenied
    case locationRestricted
    case locationServicesDisabled
    case locationAuthorizationTimedOut
    case locationNoFix
    case unconfiguredServer
    case networkUnavailable

    public var title: String {
        switch self {
        case .locationDenied: "위치 권한 거부"
        case .locationRestricted: "위치 접근 제한"
        case .locationServicesDisabled: "위치 서비스 꺼짐"
        case .locationAuthorizationTimedOut: "위치 권한 확인 지연"
        case .locationNoFix: "현재 위치 확인 불가"
        case .unconfiguredServer: "서버 설정 필요"
        case .networkUnavailable: "날씨 불러오기 실패"
        }
    }

    public var detail: String {
        switch self {
        case .locationDenied:
            "시계 설정 > 개인정보 보호 및 보안 > 위치 서비스에서 오늘날씨의 위치 권한을 허용하거나 저장된 장소를 선택하세요."
        case .locationRestricted:
            "기기 제한으로 현재 위치를 사용할 수 없습니다. 저장된 장소를 선택하세요."
        case .locationServicesDisabled:
            "Apple Watch 설정에서 위치 서비스를 켠 뒤 다시 시도하거나 저장된 장소를 선택하세요."
        case .locationAuthorizationTimedOut:
            "위치 권한 응답이 완료되지 않았습니다. 다시 시도하거나 저장된 장소를 선택하세요."
        case .locationNoFix:
            "현재 위치 신호를 받지 못했습니다. 잠시 후 다시 시도하거나 저장된 장소를 선택하세요."
        case .unconfiguredServer:
            "날씨 서버 주소가 구성되지 않았습니다. 빌드 설정을 확인하세요."
        case .networkUnavailable:
            "연결 상태를 확인한 뒤 다시 시도하세요."
        }
    }

    public static func from(_ error: WatchLocationError) -> WatchAppFailureState {
        switch error {
        case .denied: .locationDenied
        case .restricted: .locationRestricted
        case .servicesDisabled: .locationServicesDisabled
        case .authorizationTimedOut: .locationAuthorizationTimedOut
        case .noFix: .locationNoFix
        }
    }
}

/// Pure MainActor session state for W1/W4/W5 navigation, route handling, freshness re-evaluation,
/// and overlapping refresh token safety.
@MainActor
public final class WatchAppSession {
    public var selection: WatchPlaceSelection
    public var savedPlaces: [WatchSavedPlace]
    public var units: WatchUnits
    public var snapshot: WatchWeatherSnapshot?
    public var isRefreshing = false
    public var failure: WatchAppFailureState?
    public var activeRoute: WatchRoute?
    public var navigationPath: [WatchAppDestination] = []
    public var showPlaces = false
    public var unknownPlaceNotice: String?
    public var now: Date

    private let store: WatchSnapshotStore
    private let nowProvider: @Sendable () -> Date
    private var activeRefreshID: UUID?
    private var hasInitiatedStartupRefresh = false

    public init(
        store: WatchSnapshotStore,
        now: @escaping @Sendable () -> Date = { Date() }
    ) {
        self.store = store
        self.nowProvider = now
        let initial = store.selectedPlace()
        self.selection = initial
        self.savedPlaces = store.savedPlaces()
        self.units = store.units()
        self.snapshot = store.snapshot(for: initial.id)
        self.now = now()
    }

    public var presentation: WatchDeparturePresentation? {
        snapshot.map { WatchDepartureFormatter.format(snapshot: $0, now: now) }
    }

    public var nextFreshnessTransition: Date? {
        WatchFreshness.nextTransition(
            observedAt: snapshot?.departure.temperatureObservedAt,
            now: now
        )
    }

    /// True if startup `.task` should kick off an initial refresh (returns false if `.onOpenURL` already started one).
    public func consumeStartupRefreshEligibility() -> Bool {
        guard !hasInitiatedStartupRefresh else { return false }
        hasInitiatedStartupRefresh = true
        return true
    }

    /// Handles an incoming `WatchRoute` (e.g., tapping F1 complication).
    /// - Clears any pushed subview in `navigationPath`.
    /// - Opens W1 for known places and returns `true` when the caller should refresh.
    /// - For unknown/deleted saved places, opens W4 (`showPlaces = true`) with explicit notice
    ///   instead of silently falling back to `.currentLocation` or resurrecting stale cache.
    @discardableResult
    public func handleRoute(_ route: WatchRoute) -> Bool {
        activeRoute = route
        hasInitiatedStartupRefresh = true
        savedPlaces = store.savedPlaces()
        units = store.units()
        now = nowProvider()
        navigationPath = []

        switch route.screen {
        case .places:
            showPlaces = true
            return false
        case .today, .rain, .air:
            if route.placeID == WatchPlaceSelection.currentLocationID {
                selectPlace(.currentLocation)
                return true
            }
            if let saved = savedPlaces.first(where: { $0.id == route.placeID }) {
                selectPlace(saved.selection)
                return true
            }
            // Unknown or removed saved place: direct the wearer to W4 per spec rule 1.
            unknownPlaceNotice = "선택한 장소를 찾을 수 없습니다. 장소를 다시 선택하세요."
            showPlaces = true
            return false
        }
    }

    public func selectPlace(_ newSelection: WatchPlaceSelection) {
        selection = newSelection
        store.saveSelectedPlace(newSelection)
        snapshot = store.snapshot(for: newSelection.id)
        failure = nil
        unknownPlaceNotice = nil
        showPlaces = false
        navigationPath = []
        now = nowProvider()
    }

    /// Re-evaluates freshness on boundary crossing while W1 remains visible.
    public func recheckFreshness() {
        now = nowProvider()
    }

    /// Called when the Watch app returns to `.active` scene phase.
    /// Advances the clock and returns `true` to trigger a foreground refresh.
    @discardableResult
    public func sceneDidBecomeActive() -> Bool {
        now = nowProvider()
        savedPlaces = store.savedPlaces()
        units = store.units()
        return true
    }

    public func beginRefreshToken() -> UUID {
        let token = UUID()
        activeRefreshID = token
        isRefreshing = true
        return token
    }

    public func finishRefreshToken(_ token: UUID) {
        guard activeRefreshID == token else { return }
        activeRefreshID = nil
        isRefreshing = false
    }

    public func isCurrentRefreshToken(_ token: UUID) -> Bool {
        activeRefreshID == token
    }

    public func shouldApplySnapshot(
        _ candidate: WatchWeatherSnapshot,
        expectedSelection: WatchPlaceSelection,
        expectedUnits: WatchUnits,
        expectedIdentity: String,
        token: UUID
    ) -> Bool {
        activeRefreshID == token
            && selection == expectedSelection
            && units == expectedUnits
            && candidate.requestIdentity == expectedIdentity
    }
}
