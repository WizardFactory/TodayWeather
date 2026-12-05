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
/// Navigation invariant: ONLY explicit route handling (`handleRoute(_:)`), explicit place selection
/// (`selectPlace(_:)`) and explicit recovery actions (`perform(_:)`) may mutate `navigationPath` or
/// `showPlaces`. Background/foreground refreshes, `sceneDidBecomeActive()`, phone catalog updates,
/// connectivity recovery and boundary timers never dismiss user navigation, so a retry or reconnection
/// returns the wearer to the same metric (W1/W2/W3) and place.
///
/// Context invariant: `contextGeneration` advances on every place switch, units/air-standard change
/// and catalog change affecting the selection. A refresh captures it at start and discards any late
/// GPS fix, HTTP response or failure produced under an older generation.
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
    /// The phone catalog no longer lists the Watch-selected saved place. The selection is kept and
    /// `recovery` offers 현재 위치 사용 / 장소 선택 instead of silently switching places.
    public private(set) var isSelectionRemoved = false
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
    /// The refresh that was in flight when connectivity came back (see `handleConnectivityRestored()`).
    @ObservationIgnored private var connectivityRestoredDuringRefresh: UUID?
    /// A follow-up refresh for a newer context is already queued (see `scheduleContextFollowUpRefresh()`).
    @ObservationIgnored private var contextFollowUpScheduled = false
    @ObservationIgnored private var displayBoundaryTask: Task<Void, Never>?
    @ObservationIgnored private var unitsObserver: UnitsObserverToken?
    @ObservationIgnored private var catalogObserver: UnitsObserverToken?
    /// Store units decoded once and reused by every render tick; invalidated by
    /// `unitsDidChangeNotification`, phone catalog sync and explicit refresh reconciliation.
    @ObservationIgnored private var liveUnitsCache: WatchUnits?
    /// See the context invariant above.
    @ObservationIgnored public private(set) var contextGeneration: UInt64 = 0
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

        let initialState = store.selectionState()
        let initialUnits = store.unitsIfAccessible()
        self.selection = initialState.selection
        self.savedPlaces = initialState.savedPlaces
        self.isSelectionRemoved = initialState.isSelectionRemoved
        self.liveUnitsCache = initialUnits
        self.units = initialUnits ?? .mobileDefault
        self.snapshot = initialState.isSelectionRemoved ? nil : store.snapshot(for: initialState.selection.id)
        self.now = now()
        reconcileSnapshotWithActiveUnits()
        scheduleDisplayBoundaryCheck()

        self.unitsObserver = Self.observe(WatchSnapshotStore.unitsDidChangeNotification, store: store, owner: self) { session in
            session.handleStoreUnitsChanged()
        }
        self.catalogObserver = Self.observe(WatchSnapshotStore.catalogDidChangeNotification, store: store, owner: self) { session in
            session.handleCatalogChanged()
        }
    }

    private static func observe(
        _ name: Notification.Name,
        store: WatchSnapshotStore,
        owner: WatchAppSession,
        handler: @escaping @MainActor (WatchAppSession) -> Void
    ) -> UnitsObserverToken {
        let token = NotificationCenter.default.addObserver(forName: name, object: nil, queue: nil) { [weak owner, weak store] note in
            // Only posts about this session's backing storage (or object-less posts) concern it.
            if let sender = note.object as? WatchSnapshotStore,
               let store, sender !== store, sender.storageIdentity != store.storageIdentity { return }
            if Thread.isMainThread {
                MainActor.assumeIsolated {
                    if let owner { handler(owner) }
                }
            } else {
                Task { @MainActor [weak owner] in
                    if let owner { handler(owner) }
                }
            }
        }
        return UnitsObserverToken(token)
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

    /// The snapshot only when it belongs to the selected place and matches both the session units and
    /// the store's live units (which include the air standard). Reads the cached store units, so render
    /// ticks never decode them.
    private var unitConsistentSnapshot: WatchWeatherSnapshot? {
        guard !isSelectionRemoved,
              let snapshot,
              Self.snapshot(snapshot, belongsTo: selection),
              snapshot.units == units,
              snapshot.units == liveStoreUnits() else { return nil }
        return snapshot
    }

    /// A current-location cache serves `.currentLocation`; a saved cache serves only the same saved
    /// entry (same identifier and request data).
    nonisolated static func snapshot(_ snapshot: WatchWeatherSnapshot, belongsTo selection: WatchPlaceSelection) -> Bool {
        guard snapshot.placeID == selection.id else { return false }
        return selection.isCurrentLocation ? snapshot.selection.isCurrentLocation : snapshot.selection == selection
    }

    /// The cached-or-read store units; `nil` only while the shared store lock is unavailable.
    private func liveStoreUnitsIfAccessible() -> WatchUnits? {
        if let liveUnitsCache { return liveUnitsCache }
        let read = store.unitsIfAccessible()
        liveUnitsCache = read
        return read
    }

    private func liveStoreUnits() -> WatchUnits {
        liveStoreUnitsIfAccessible() ?? units
    }

    /// Re-reads the store units, replacing the render cache.
    private func reloadStoreUnits() -> WatchUnits? {
        liveUnitsCache = store.unitsIfAccessible()
        return liveUnitsCache
    }

    /// W1 recovery state for the selected place (see `recovery(for:)`), or `nil` when healthy.
    public var recovery: WatchRecoveryPresentation? {
        recovery(for: .departure)
    }

    /// W5 recovery state for the selected place as shown on `metric`'s screen (W1 `.departure`,
    /// W2 `.rain`, W3 `.air(primaryPollutant)`), or `nil` when the selection is healthy. Cache
    /// validity, source and reference time come from that metric's own record.
    public func recovery(for metric: WatchRecoveryMetric) -> WatchRecoveryPresentation? {
        WatchRecoveryPlanner.make(
            selection: selection,
            isSelectionRemoved: isSelectionRemoved,
            savedPlaces: savedPlaces,
            failure: failure,
            snapshot: unitConsistentSnapshot,
            fromPersistedCache: snapshotLoadedFromCache,
            now: now,
            metric: metric
        )
    }

    public var isInitialLoading: Bool {
        isRefreshing && snapshot == nil && failure == nil
    }

    /// True when the active selection is `.currentLocation` and refresh failed,
    /// so any displayed cached snapshot explicitly labels the last resolved area as a previous location.
    public var showsPreviousLocationLabel: Bool {
        guard unitConsistentSnapshot != nil else { return false }
        return selection.isCurrentLocation && failure != nil
    }

    /// Earliest upcoming display boundary across departure freshness, the next local midnight
    /// (when today's daily range is displayed), W2 rain rows/cycle expiry and each pollutant's freshness.
    public var nextDisplayTransition: Date? {
        guard let snapshot = unitConsistentSnapshot else { return nil }
        let candidates: [Date?] = [
            snapshot.nextFreshnessTransition(after: now),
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
        reloadCatalogState()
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
            if isSelectionRemoved, route.placeID == selection.id {
                unknownPlaceNotice = "선택한 장소 ‘\(selection.displayName)’이(가) iPhone 장소 목록에서 삭제되었습니다. 장소를 다시 선택하세요."
            } else {
                unknownPlaceNotice = "선택한 장소를 찾을 수 없습니다. 장소를 다시 선택하세요."
            }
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
        isSelectionRemoved = false
        advanceContext()
        store.saveSelectedPlace(newSelection)
        units = liveStoreUnits()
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

    /// W5 `현재 위치 사용`: selects the Watch's own location (requesting permission when needed).
    public func useCurrentLocation() {
        selectPlaceAndRefresh(.currentLocation)
    }

    /// Performs a W5 recovery action. `.retry` keeps the current navigation, so the wearer stays on the
    /// metric and place being viewed; it refreshes the place selected when it was tapped, and is dropped
    /// if another place, catalog or units take over before it starts (see `startRetry`).
    public func perform(_ action: WatchRecoveryAction) {
        switch action {
        case .retry:
            startRetry(expectedContext: contextGeneration, expectedSelection: selection, isConnectivityRetry: false)
        case .choosePlace:
            showPlaces = true
        case .useCurrentLocation:
            useCurrentLocation()
        }
    }

    /// Network connectivity came back. Retries a refresh that failed for lack of network, keeping the
    /// selected place and the metric being viewed.
    ///
    /// While a refresh is in flight the event is recorded for it: if that refresh then fails with
    /// `.networkUnavailable` (still the current context, place not removed) it is retried once.
    /// Returns `true` when a refresh was started or a retry was armed for the in-flight one.
    @discardableResult
    public func handleConnectivityRestored() -> Bool {
        guard !isSelectionRemoved else { return false }
        if isRefreshing, let activeRefreshID {
            connectivityRestoredDuringRefresh = activeRefreshID
            return true
        }
        guard failure == .networkUnavailable else { return false }
        startRetry(expectedContext: contextGeneration, expectedSelection: selection, isConnectivityRetry: false)
        return true
    }

    /// Starts a retry for the context and place it was decided for (W5 `다시 시도`, the refresh rows,
    /// reconnection and late location authorization). When the task starts, a place switch, catalog or
    /// units change or a removal since then cancels it: a retry never requests a place it was not
    /// decided for. Only `isConnectivityRetry` retries are the single automatic reconnection retry.
    private func startRetry(expectedContext: UInt64, expectedSelection: WatchPlaceSelection, isConnectivityRetry: Bool) {
        Task { @MainActor [weak self] in
            guard let self,
                  self.contextGeneration == expectedContext,
                  self.selection == expectedSelection,
                  !self.isSelectionRemoved else { return }
            await self.performRefresh(isConnectivityRetry: isConnectivityRetry)
        }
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
        reloadCatalogState()
        reconcileSnapshotWithActiveUnits(forceReload: true)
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
        startRetry(expectedContext: contextGeneration, expectedSelection: selection, isConnectivityRetry: false)
        return true
    }

    /// Refreshes the currently selected place without modifying user navigation state.
    /// Advances `now` at both start and completion (success or failure) before rescheduling display boundaries.
    ///
    /// Every result produced after an `await` (location fix, HTTP response, failure) is applied only
    /// while the refresh token and the captured `contextGeneration` are both still current.
    public func refresh() async {
        await performRefresh(isConnectivityRetry: false)
    }

    /// - Parameter isConnectivityRetry: this refresh is the single automatic retry of one that failed
    ///   for lack of network after connectivity came back; it never schedules another.
    private func performRefresh(isConnectivityRetry: Bool) async {
        let token = beginRefreshToken()
        pendingLateAuthorizationRecovery = false
        now = nowProvider()
        reloadCatalogState()
        reconcileSnapshotWithActiveUnits(forceReload: true)
        failure = nil
        var requestedContext: UInt64?
        var requestedSelection: WatchPlaceSelection?

        defer {
            now = nowProvider()
            reconcileSnapshotWithActiveUnits(forceReload: true)
            let wasCurrentToken = isCurrentRefreshToken(token)
            let connectivityRestored = connectivityRestoredDuringRefresh == token
            if connectivityRestored {
                connectivityRestoredDuringRefresh = nil
            }
            finishRefreshToken(token)
            scheduleDisplayBoundaryCheck()
            if wasCurrentToken {
                let shouldRecover = pendingLateAuthorizationRecovery
                    && selection.isCurrentLocation
                    && !isRefreshing
                    && (failure == .locationAuthorizationTimedOut || failure == .locationDenied)
                pendingLateAuthorizationRecovery = false
                // Connectivity came back while this request was failing: retry once for the same
                // place, units and metric (navigation is never touched).
                let shouldRetryAfterReconnect = connectivityRestored
                    && !isConnectivityRetry
                    && failure == .networkUnavailable
                    && !isRefreshing
                    && !isSelectionRemoved
                    && requestedContext == contextGeneration
                    && requestedSelection == selection
                if shouldRecover {
                    startRetry(expectedContext: contextGeneration, expectedSelection: selection, isConnectivityRetry: false)
                } else if shouldRetryAfterReconnect, let requestedContext, let requestedSelection {
                    startRetry(expectedContext: requestedContext, expectedSelection: requestedSelection, isConnectivityRetry: true)
                }
            }
        }

        // A removed saved place is never fetched; `recovery` offers 현재 위치 사용 / 장소 선택.
        guard !isSelectionRemoved else { return }

        let targetSelection = selection
        let targetUnits = units
        let context = contextGeneration
        requestedContext = context
        requestedSelection = targetSelection
        func stillCurrent() -> Bool {
            isCurrentRefreshToken(token) && contextGeneration == context && selection == targetSelection
        }

        var resolvedCoordinate: WatchCoordinate? = targetSelection.savedCoordinate
        if targetSelection.isCurrentLocation {
            guard let locationProvider else {
                guard stillCurrent() else { return }
                failure = .locationNoFix
                return
            }
            let fixResult = await locationProvider()
            // A fix (or failure) that arrives after a place, units or catalog change is discarded
            // before any request is sent for it.
            guard stillCurrent() else { return }
            switch fixResult {
            case .success(let coordinate):
                resolvedCoordinate = coordinate
            case .failure(let error):
                failure = WatchAppFailureState.from(error)
                return
            }
        }

        guard serverConfigured, let coordinator else {
            guard stillCurrent() else { return }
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
                retryAfterPeerFailure: true,
                contextToken: context
            )
            guard stillCurrent() else {
                return
            }
            if let fresh = result {
                if let latestUnits = reloadStoreUnits() {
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
            guard let latestUnits = reloadStoreUnits(),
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
            guard stillCurrent() else { return }
            switch error {
            case .missingServerURL:
                failure = .unconfiguredServer
            default:
                failure = .networkUnavailable
            }
        } catch {
            guard stillCurrent() else { return }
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
            && !isSelectionRemoved
    }

    /// Advances the context token and supersedes in-flight coordinator work from older contexts.
    private func advanceContext() {
        contextGeneration &+= 1
        let token = contextGeneration
        if let coordinator {
            Task { await coordinator.advanceContext(to: token) }
        }
    }

    private func handleStoreUnitsChanged() {
        let previousUnits = units
        let previousSnapshot = snapshot
        reconcileSnapshotWithActiveUnits(forceReload: true)
        if units != previousUnits {
            advanceContext()
            // The in-flight request was for the old units and will be discarded: replace it.
            if isRefreshing {
                scheduleContextFollowUpRefresh()
            }
        }
        if units != previousUnits || snapshot != previousSnapshot {
            scheduleDisplayBoundaryCheck()
        }
    }

    /// Queues exactly one refresh for the newest context after a units/standard change or an edit of
    /// the selected place's request data. Several changes in the same main-actor turn share it; the new
    /// refresh supersedes any in-flight one, whose late result is discarded by the context guard.
    private func scheduleContextFollowUpRefresh() {
        guard !contextFollowUpScheduled else { return }
        contextFollowUpScheduled = true
        Task { @MainActor [weak self] in
            guard let self else { return }
            self.contextFollowUpScheduled = false
            guard !self.isSelectionRemoved else { return }
            await self.refresh()
        }
    }

    /// A phone catalog was applied: refresh the list, adopt updated request data for the selected
    /// place, and surface removal without switching places.
    private func handleCatalogChanged() {
        let previousSelection = selection
        let wasRemoved = isSelectionRemoved
        reloadCatalogState()
        reconcileSnapshotWithActiveUnits(forceReload: true)
        let selectionChanged = selection != previousSelection
        if selectionChanged || isSelectionRemoved != wasRemoved {
            advanceContext()
            snapshot = isSelectionRemoved ? nil : store.snapshot(for: selection.id)
            snapshotLoadedFromCache = true
            if isSelectionRemoved {
                failure = nil
            }
        } else if snapshot != nil, store.snapshot(for: selection.id) == nil {
            // The catalog invalidated the cache of the selected place.
            snapshot = nil
            snapshotLoadedFromCache = true
        }
        now = nowProvider()
        scheduleDisplayBoundaryCheck()
        // Edited request data (or a restored place) needs a fetch for the new context, also when a
        // refresh for the old data is still in flight: that one's result is discarded.
        if (selectionChanged || wasRemoved) && !isSelectionRemoved {
            scheduleContextFollowUpRefresh()
        }
    }

    /// Reloads the synced catalog and the availability of the selected place. Adopts the stored
    /// selection only when it is the same place with updated request data.
    private func reloadCatalogState() {
        let state = store.selectionState()
        savedPlaces = state.savedPlaces
        if state.selection.id == selection.id {
            if state.selection != selection {
                selection = state.selection
            }
            isSelectionRemoved = state.isSelectionRemoved
        } else {
            isSelectionRemoved = false
        }
    }

    /// Aligns `units` and `snapshot` with the store units. Render ticks use the cached store units;
    /// `forceReload` re-reads them (refresh, scene activation, store notifications).
    private func reconcileSnapshotWithActiveUnits(forceReload: Bool = false) {
        let latest = forceReload ? reloadStoreUnits() : liveStoreUnitsIfAccessible()
        guard let latestUnits = latest else {
            return
        }
        units = latestUnits
        if snapshot?.units != units {
            snapshot = isSelectionRemoved ? nil : store.snapshot(for: selection.id)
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
