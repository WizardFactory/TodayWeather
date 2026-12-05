import Foundation
import Observation

public enum WatchAppDestination: Hashable, Sendable {
    /// W2, optionally focused on the interval an F2 tap carried.
    case rain(focusedIntervalID: String? = nil)
    /// W3 with `primaryPollutant` first (PM2.5 by default, or the pollutant an F3 tap carried).
    case air(primaryPollutant: WatchPollutant = .pm25)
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

private final class UnitsObserverToken: @unchecked Sendable {
    private let token: NSObjectProtocol

    init(_ token: NSObjectProtocol) {
        self.token = token
    }

    deinit {
        NotificationCenter.default.removeObserver(token)
    }
}

/// Single source of truth for Watch W1/W4/W5 state, navigation, refresh orchestration,
/// freshness & local-midnight boundary scheduling, and late-authorization recovery.
///
/// Navigation invariant: ONLY explicit route handling (`handleRoute(_:)`) and explicit
/// place selection (`selectPlace(_:)`) may mutate `navigationPath` or `showPlaces`.
/// Background/foreground refreshes, `sceneDidBecomeActive()`, and boundary timers never
/// dismiss user navigation.
@MainActor
@Observable
public final class WatchAppSession {
    public var selection: WatchPlaceSelection
    public var savedPlaces: [WatchSavedPlace]
    public var units: WatchUnits
    public var snapshot: WatchWeatherSnapshot?
    /// `false` only while `snapshot` is the one a live `refresh()` applied in this process. Every store
    /// read assigned to `snapshot` (launch, place selection, unit reconciliation, peer fallback) sets
    /// it to `true`, so an unattributed (VC) rain cycle is never reused from storage. A warm scene
    /// activation keeps the in-memory snapshot and its origin.
    public private(set) var snapshotLoadedFromCache = true
    public var isRefreshing = false
    public var failure: WatchAppFailureState?
    public var activeRoute: WatchRoute?
    public var navigationPath: [WatchAppDestination] = []
    public var showPlaces = false {
        didSet {
            if !showPlaces {
                unknownPlaceNotice = nil
            }
        }
    }
    public var unknownPlaceNotice: String?
    public var now: Date

    @ObservationIgnored private let store: WatchSnapshotStore
    @ObservationIgnored private let nowProvider: @Sendable () -> Date
    @ObservationIgnored private let sleep: @Sendable (Duration) async throws -> Void
    @ObservationIgnored private let locationProvider: (@MainActor () async -> Result<WatchCoordinate, WatchLocationError>)?
    @ObservationIgnored private let coordinator: WatchRefreshCoordinator?
    @ObservationIgnored private let serverConfigured: Bool
    @ObservationIgnored private let onReloadWidgets: (@MainActor () -> Void)?
    @ObservationIgnored private var activeRefreshID: UUID?
    @ObservationIgnored private var hasInitiatedStartupRefresh = false
    @ObservationIgnored private var pendingLateAuthorizationRecovery = false
    @ObservationIgnored private var displayBoundaryTask: Task<Void, Never>?
    @ObservationIgnored private var unitsObserver: UnitsObserverToken?
    @ObservationIgnored public private(set) var lastScheduledBoundaryDate: Date?
    @ObservationIgnored public private(set) var lastScheduledBoundaryDelay: TimeInterval?

    public init(
        store: WatchSnapshotStore,
        now: @escaping @Sendable () -> Date = { Date() },
        sleep: @escaping @Sendable (Duration) async throws -> Void = { try await Task.sleep(for: $0) },
        locationProvider: (@MainActor () async -> Result<WatchCoordinate, WatchLocationError>)? = nil,
        coordinator: WatchRefreshCoordinator? = nil,
        serverConfigured: Bool = false,
        onReloadWidgets: (@MainActor () -> Void)? = nil
    ) {
        self.store = store
        self.nowProvider = now
        self.sleep = sleep
        self.locationProvider = locationProvider
        self.coordinator = coordinator
        self.serverConfigured = serverConfigured
        self.onReloadWidgets = onReloadWidgets

        let initial = store.selectedPlace()
        self.selection = initial
        self.savedPlaces = store.savedPlaces()
        self.units = store.units()
        self.snapshot = store.snapshot(for: initial.id)
        self.now = now()
        reconcileSnapshotWithActiveUnits()
        scheduleDisplayBoundaryCheck()

        let observer = NotificationCenter.default.addObserver(
            forName: WatchSnapshotStore.unitsDidChangeNotification,
            object: nil,
            queue: nil
        ) { [weak self] _ in
            if Thread.isMainThread {
                MainActor.assumeIsolated {
                    self?.handleStoreUnitsChanged()
                }
            } else {
                Task { @MainActor [weak self] in
                    self?.handleStoreUnitsChanged()
                }
            }
        }
        self.unitsObserver = UnitsObserverToken(observer)
    }

    public var presentation: WatchDeparturePresentation? {
        guard let snapshot = unitConsistentSnapshot else { return nil }
        return WatchDepartureFormatter.format(snapshot: snapshot, now: now)
    }

    /// W2 rows for the selected place, hidden while the cached snapshot's units are stale.
    public func rainPresentation(focusedIntervalID: String?) -> WatchRainPresentation? {
        guard let snapshot = unitConsistentSnapshot else { return nil }
        return WatchRainFormatter.format(
            snapshot: snapshot,
            now: now,
            focusedIntervalID: focusedIntervalID,
            fromPersistedCache: snapshotLoadedFromCache
        )
    }

    /// W3 cards for the selected place with `primaryPollutant` first, hidden while units are stale.
    public func airPresentation(primaryPollutant: WatchPollutant) -> WatchAirPresentation? {
        guard let snapshot = unitConsistentSnapshot else { return nil }
        return WatchAirFormatter.format(snapshot: snapshot, primaryPollutant: primaryPollutant, now: now)
    }

    /// The snapshot only when it matches both the session units and the store's live units.
    private var unitConsistentSnapshot: WatchWeatherSnapshot? {
        let liveUnits = store.unitsIfAccessible() ?? units
        guard let snapshot, snapshot.units == units, snapshot.units == liveUnits else { return nil }
        return snapshot
    }

    public var isInitialLoading: Bool {
        isRefreshing && snapshot == nil && failure == nil
    }

    /// True when the active selection is `.currentLocation` and refresh failed,
    /// so any displayed cached snapshot explicitly labels the last resolved area as a previous location.
    public var showsPreviousLocationLabel: Bool {
        let liveUnits = store.unitsIfAccessible() ?? units
        guard let snapshot, snapshot.units == units, snapshot.units == liveUnits else { return false }
        return selection.isCurrentLocation && failure != nil
    }

    /// Earliest upcoming display boundary across departure freshness, the next local midnight
    /// (when today's daily range is displayed), W2 rain rows/cycle expiry and each pollutant's freshness.
    public var nextDisplayTransition: Date? {
        guard let snapshot = unitConsistentSnapshot else { return nil }
        let candidates: [Date?] = [
            WatchFreshness.nextTransition(observedAt: snapshot.departure.temperatureObservedAt, now: now),
            nextLocalMidnightTransition(),
            WatchRainFormatter.nextTransition(snapshot: snapshot, now: now, fromPersistedCache: snapshotLoadedFromCache),
            WatchAirFormatter.nextTransition(snapshot: snapshot, primaryPollutant: .pm25, now: now),
            WatchAirFormatter.nextTransition(snapshot: snapshot, primaryPollutant: .pm10, now: now),
        ]
        return candidates.compactMap { $0 }.min()
    }

    public var nextFreshnessTransition: Date? {
        nextDisplayTransition
    }

    /// True if startup `.task` should kick off an initial refresh (returns false if `.onOpenURL` already started one).
    public func consumeStartupRefreshEligibility() -> Bool {
        guard !hasInitiatedStartupRefresh else { return false }
        hasInitiatedStartupRefresh = true
        return true
    }

    public func startIfNeeded() async {
        guard consumeStartupRefreshEligibility() else { return }
        await refresh()
    }

    /// Handles an incoming `WatchRoute` (e.g., tapping an F1, F2 or F3 complication).
    /// - Clears any pushed subview in `navigationPath`.
    /// - Opens W1 for known places (pushing W2 or W3 for rain/air routes, with the routed interval or
    ///   pollutant) and returns `true` when the caller should refresh.
    /// - For unknown/deleted saved places, opens W4 (`showPlaces = true`) with explicit notice
    ///   instead of silently falling back to `.currentLocation` or resurrecting stale cache.
    @discardableResult
    public func handleRoute(_ route: WatchRoute) -> Bool {
        activeRoute = route
        hasInitiatedStartupRefresh = true
        savedPlaces = store.savedPlaces()
        reconcileSnapshotWithActiveUnits()
        now = nowProvider()
        navigationPath = []

        switch route.screen {
        case .places:
            showPlaces = true
            return false
        case .today, .rain, .air:
            let target: WatchPlaceSelection?
            if route.placeID == WatchPlaceSelection.currentLocationID {
                target = .currentLocation
            } else {
                target = savedPlaces.first(where: { $0.id == route.placeID })?.selection
            }
            if let target {
                selectPlace(target)
                switch route.screen {
                case .rain:
                    navigationPath = [.rain(focusedIntervalID: route.intervalID)]
                case .air:
                    navigationPath = [.air(primaryPollutant: route.pollutant ?? .pm25)]
                case .today, .places:
                    break
                }
                return true
            }
            // Unknown or removed saved place: direct the wearer to W4 per spec rule 1.
            unknownPlaceNotice = "선택한 장소를 찾을 수 없습니다. 장소를 다시 선택하세요."
            showPlaces = true
            return false
        }
    }

    public func handleURL(_ url: URL) {
        guard let route = WatchRoute(url: url) else { return }
        let shouldRefresh = handleRoute(route)
        scheduleDisplayBoundaryCheck()
        if shouldRefresh {
            onReloadWidgets?()
            Task { await refresh() }
        }
    }

    public func selectPlace(_ newSelection: WatchPlaceSelection) {
        selection = newSelection
        store.saveSelectedPlace(newSelection)
        units = store.units()
        snapshot = store.snapshot(for: newSelection.id)
        snapshotLoadedFromCache = true
        reconcileSnapshotWithActiveUnits()
        failure = nil
        unknownPlaceNotice = nil
        showPlaces = false
        navigationPath = []
        now = nowProvider()
        scheduleDisplayBoundaryCheck()
    }

    public func selectPlaceAndRefresh(_ newSelection: WatchPlaceSelection) {
        selectPlace(newSelection)
        onReloadWidgets?()
        Task { await refresh() }
    }

    /// Re-evaluates freshness and daily-range date on boundary crossing without touching user navigation.
    public func recheckFreshness() {
        now = nowProvider()
        reconcileSnapshotWithActiveUnits()
    }

    /// Called when the Watch app returns to `.active` scene phase.
    /// Advances the clock and reloads catalog/units without touching user navigation.
    @discardableResult
    public func sceneDidBecomeActive() -> Bool {
        now = nowProvider()
        savedPlaces = store.savedPlaces()
        reconcileSnapshotWithActiveUnits()
        scheduleDisplayBoundaryCheck()
        return true
    }

    public func handleScenePhaseActive() {
        let shouldRefresh = sceneDidBecomeActive()
        if shouldRefresh && !isRefreshing {
            Task { await refresh() }
        }
    }

    /// Triggered when Watch location authorization transitions to `.authorized` outside an active prompt
    /// (for example after the 30s authorization timeout or returning from Watch Settings).
    /// If a refresh is currently unwinding from a timeout, records a deferred recovery trigger so
    /// the completion `defer` immediately schedules a recovery refresh without losing the event.
    @discardableResult
    public func handleLateLocationAuthorizationGranted() -> Bool {
        guard selection.isCurrentLocation else {
            return false
        }
        if isRefreshing {
            pendingLateAuthorizationRecovery = true
            return true
        }
        guard failure == .locationAuthorizationTimedOut || failure == .locationDenied else {
            return false
        }
        Task { @MainActor [weak self] in
            await self?.refresh()
        }
        return true
    }

    /// Refreshes the currently selected place without modifying user navigation state.
    /// Advances `now` at both start and completion (success or failure) before rescheduling display boundaries.
    public func refresh() async {
        let token = beginRefreshToken()
        pendingLateAuthorizationRecovery = false
        now = nowProvider()
        savedPlaces = store.savedPlaces()
        reconcileSnapshotWithActiveUnits()
        failure = nil

        defer {
            now = nowProvider()
            reconcileSnapshotWithActiveUnits()
            let wasCurrentToken = isCurrentRefreshToken(token)
            finishRefreshToken(token)
            scheduleDisplayBoundaryCheck()
            if wasCurrentToken {
                let shouldRecover = pendingLateAuthorizationRecovery
                    && selection.isCurrentLocation
                    && !isRefreshing
                    && (failure == .locationAuthorizationTimedOut || failure == .locationDenied)
                pendingLateAuthorizationRecovery = false
                if shouldRecover {
                    Task { @MainActor [weak self] in
                        await self?.refresh()
                    }
                }
            }
        }

        let targetSelection = selection
        let targetUnits = units

        var resolvedCoordinate: WatchCoordinate? = targetSelection.savedCoordinate
        if targetSelection.isCurrentLocation {
            guard let locationProvider else {
                guard isCurrentRefreshToken(token), selection == targetSelection else { return }
                failure = .locationNoFix
                return
            }
            let fixResult = await locationProvider()
            switch fixResult {
            case .success(let coordinate):
                resolvedCoordinate = coordinate
            case .failure(let error):
                guard isCurrentRefreshToken(token), selection == targetSelection else { return }
                failure = WatchAppFailureState.from(error)
                return
            }
        }

        guard serverConfigured, let coordinator else {
            guard isCurrentRefreshToken(token), selection == targetSelection else { return }
            failure = .unconfiguredServer
            return
        }

        let expectedIdentity = targetSelection.requestIdentity(resolvedFix: resolvedCoordinate, units: targetUnits)
        let preRefreshSequence = store.snapshotSequenceIfAccessible(for: targetSelection.id)
        do {
            let result = try await coordinator.refresh(
                selection: targetSelection,
                coordinate: resolvedCoordinate,
                units: targetUnits,
                respectCrossProcessLease: true,
                retryAfterPeerFailure: true
            )
            guard isCurrentRefreshToken(token), selection == targetSelection else {
                return
            }
            if let fresh = result {
                if let latestUnits = store.unitsIfAccessible() {
                    units = latestUnits
                }
                if shouldApplySnapshot(
                    fresh,
                    expectedSelection: targetSelection,
                    expectedUnits: targetUnits,
                    expectedIdentity: expectedIdentity,
                    token: token
                ) {
                    snapshot = fresh
                    snapshotLoadedFromCache = false
                    now = nowProvider()
                    failure = nil
                    onReloadWidgets?()
                } else if units != targetUnits {
                    reconcileSnapshotWithActiveUnits()
                }
                return
            }

            // Coordinator returned `nil` (peer already saved a newer matching snapshot, units switched
            // mid-flight, peer wait timed out, or shared store lock failed).
            guard let latestUnits = store.unitsIfAccessible(),
                  let preSeq = preRefreshSequence,
                  let pollState = store.peerPollState(
                    for: targetSelection.id,
                    identity: expectedIdentity,
                    units: latestUnits,
                    now: nowProvider()
                  ) else {
                failure = .networkUnavailable
                return
            }
            units = latestUnits
            if latestUnits != targetUnits {
                reconcileSnapshotWithActiveUnits()
            } else if let stored = pollState.snapshot,
                      stored.selection == targetSelection,
                      stored.units == latestUnits,
                      stored.requestIdentity == expectedIdentity,
                      pollState.sequence > preSeq {
                snapshot = stored
                snapshotLoadedFromCache = true
                now = nowProvider()
                failure = nil
            } else {
                failure = .networkUnavailable
            }
        } catch let error as WatchWeatherClientError {
            guard isCurrentRefreshToken(token), selection == targetSelection else { return }
            switch error {
            case .missingServerURL:
                failure = .unconfiguredServer
            default:
                failure = .networkUnavailable
            }
        } catch {
            guard isCurrentRefreshToken(token), selection == targetSelection else { return }
            failure = .networkUnavailable
        }
    }

    public func scheduleDisplayBoundaryCheck() {
        displayBoundaryTask?.cancel()
        displayBoundaryTask = nil
        lastScheduledBoundaryDate = nil
        lastScheduledBoundaryDelay = nil

        guard let nextTransition = nextDisplayTransition else { return }
        let delay = max(0.05, nextTransition.timeIntervalSince(now))
        lastScheduledBoundaryDate = nextTransition
        lastScheduledBoundaryDelay = delay

        let sleepFn = sleep
        displayBoundaryTask = Task { @MainActor [weak self] in
            guard (try? await sleepFn(.seconds(delay))) != nil, !Task.isCancelled else { return }
            guard let self else { return }
            self.recheckFreshness()
            self.scheduleDisplayBoundaryCheck()
        }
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

    private func handleStoreUnitsChanged() {
        let previousUnits = units
        let previousSnapshot = snapshot
        reconcileSnapshotWithActiveUnits()
        if units != previousUnits || snapshot != previousSnapshot {
            scheduleDisplayBoundaryCheck()
        }
    }

    private func reconcileSnapshotWithActiveUnits() {
        guard let latestUnits = store.unitsIfAccessible() else {
            return
        }
        units = latestUnits
        if snapshot?.units != units {
            snapshot = store.snapshot(for: selection.id)
            snapshotLoadedFromCache = true
        }
    }

    private func nextLocalMidnightTransition() -> Date? {
        guard let snapshot,
              snapshot.units == units,
              let range = snapshot.departure.dailyRange,
              let rangeDate = range.civilDate else {
            return nil
        }
        let timeZone = TimeZone(identifier: snapshot.timeZoneID) ?? TimeZone(identifier: "Asia/Seoul") ?? .gmt
        let nowCivilDate = WatchDepartureFormatter.civilDateString(for: now, timeZone: timeZone)
        guard rangeDate == nowCivilDate else { return nil }

        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = timeZone
        guard let nextMidnight = calendar.dateInterval(of: .day, for: now)?.end,
              nextMidnight > now else {
            return nil
        }
        return nextMidnight
    }
}
