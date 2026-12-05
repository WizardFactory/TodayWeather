import Foundation

public enum WatchWidgetSnapshotDecision: Equatable, Sendable {
    case snapshot(WatchDeparturePresentation, WatchPlaceSelection)
    case previewPlaceholder
    case emptyNeedsRefresh(WatchPlaceSelection, WatchRoute)
    /// The Watch-selected saved place was removed by the phone catalog; the tap opens W4.
    case placeRemoved(WatchPlaceSelection, WatchRoute)
}

public enum WatchRainWidgetSnapshotDecision: Equatable, Sendable {
    case snapshot(WatchRainPresentation, WatchPlaceSelection)
    case previewPlaceholder
    case emptyNeedsRefresh(WatchPlaceSelection, WatchRoute)
    /// The Watch-selected saved place was removed by the phone catalog; the tap opens W4.
    case placeRemoved(WatchPlaceSelection, WatchRoute)
}

public enum WatchAirWidgetSnapshotDecision: Equatable, Sendable {
    case snapshot(WatchAirPresentation, WatchPlaceSelection)
    case previewPlaceholder
    case emptyNeedsRefresh(WatchPlaceSelection, WatchRoute)
    /// The Watch-selected saved place was removed by the phone catalog; the tap opens W4.
    case placeRemoved(WatchPlaceSelection, WatchRoute)
}

public struct WatchWidgetTimelineEntryData: Equatable, Sendable {
    public let date: Date
    public let selection: WatchPlaceSelection
    public let presentation: WatchDeparturePresentation?
    public let route: WatchRoute
    /// The selected saved place was removed by the phone catalog (no data shown, tap opens W4).
    public let placeRemoved: Bool

    public init(
        date: Date,
        selection: WatchPlaceSelection,
        presentation: WatchDeparturePresentation?,
        route: WatchRoute,
        placeRemoved: Bool = false
    ) {
        self.date = date
        self.selection = selection
        self.presentation = presentation
        self.route = route
        self.placeRemoved = placeRemoved
    }
}

public struct WatchRainTimelineEntryData: Equatable, Sendable {
    public let date: Date
    public let selection: WatchPlaceSelection
    public let presentation: WatchRainPresentation?
    public let route: WatchRoute
    public let placeRemoved: Bool

    public init(
        date: Date,
        selection: WatchPlaceSelection,
        presentation: WatchRainPresentation?,
        route: WatchRoute,
        placeRemoved: Bool = false
    ) {
        self.date = date
        self.selection = selection
        self.presentation = presentation
        self.route = route
        self.placeRemoved = placeRemoved
    }
}

public struct WatchAirTimelineEntryData: Equatable, Sendable {
    public let date: Date
    public let selection: WatchPlaceSelection
    public let pollutant: WatchPollutant
    public let presentation: WatchAirPresentation?
    public let route: WatchRoute
    public let placeRemoved: Bool

    public init(
        date: Date,
        selection: WatchPlaceSelection,
        pollutant: WatchPollutant,
        presentation: WatchAirPresentation?,
        route: WatchRoute,
        placeRemoved: Bool = false
    ) {
        self.date = date
        self.selection = selection
        self.pollutant = pollutant
        self.presentation = presentation
        self.route = route
        self.placeRemoved = placeRemoved
    }
}

/// Pure WidgetKit snapshot and timeline planning shared with `TodayWeatherWatchWidget`.
///
/// F1 (departure), F2 (rain) and F3 (air) all load through `loadValidSnapshot`, so they share the
/// same `WatchSnapshotStore` cache, `WatchRefreshCoordinator` in-flight deduplication and
/// post-`await` revalidation of the active selection, units and request identity.
public enum WatchTimelinePlanner {
    /// Upper bound on timeline entries per reload.
    public static let maximumEntries = 48

    private static func isValidSnapshot(
        _ candidate: WatchWeatherSnapshot?,
        for selection: WatchPlaceSelection,
        units: WatchUnits
    ) -> Bool {
        guard let candidate,
              candidate.selection == selection,
              candidate.units == units else {
            return false
        }
        if selection.isCurrentLocation {
            return true
        }
        let expectedIdentity = selection.requestIdentity(
            resolvedFix: selection.savedCoordinate,
            units: units
        )
        return candidate.requestIdentity == expectedIdentity
    }

    /// The cached snapshot for the active selection when it matches the active units (including the
    /// air standard) and identity. A selection the phone catalog removed never yields a snapshot.
    private static func cachedValidSnapshot(
        store: WatchSnapshotStore
    ) -> (selection: WatchPlaceSelection, snapshot: WatchWeatherSnapshot?, removed: Bool) {
        let state = store.selectionState()
        if state.isSelectionRemoved {
            return (state.selection, nil, true)
        }
        let activeUnits = store.units()
        let cached = store.snapshot(for: state.selection.id)
        return (state.selection, isValidSnapshot(cached, for: state.selection, units: activeUnits) ? cached : nil, false)
    }

    /// W4 route for a removed selection.
    public static func placesRoute(for selection: WatchPlaceSelection) -> WatchRoute {
        WatchRoute(screen: .places, placeID: selection.id)
    }

    /// Non-preview empty caches return `.emptyNeedsRefresh` (`갱신 필요`);
    /// gallery previews (`isPreview == true`) return `.previewPlaceholder`.
    public static func snapshotDecision(
        store: WatchSnapshotStore,
        isPreview: Bool,
        now: Date
    ) -> WatchWidgetSnapshotDecision {
        let (selection, cached, removed) = cachedValidSnapshot(store: store)
        if removed {
            return .placeRemoved(selection, placesRoute(for: selection))
        }
        if let cached {
            return .snapshot(WatchDepartureFormatter.format(snapshot: cached, now: now), selection)
        }
        if isPreview {
            return .previewPlaceholder
        }
        return .emptyNeedsRefresh(selection, WatchRoute.today(placeID: selection.id, metric: .temperature))
    }

    public static func rainSnapshotDecision(
        store: WatchSnapshotStore,
        isPreview: Bool,
        now: Date
    ) -> WatchRainWidgetSnapshotDecision {
        let (selection, cached, removed) = cachedValidSnapshot(store: store)
        if removed {
            return .placeRemoved(selection, placesRoute(for: selection))
        }
        if let cached {
            // A widget snapshot always renders a stored copy.
            return .snapshot(WatchRainFormatter.format(snapshot: cached, now: now, fromPersistedCache: true), selection)
        }
        if isPreview {
            return .previewPlaceholder
        }
        return .emptyNeedsRefresh(selection, WatchRoute.rain(placeID: selection.id, intervalID: nil))
    }

    public static func airSnapshotDecision(
        store: WatchSnapshotStore,
        pollutant: WatchPollutant,
        isPreview: Bool,
        now: Date
    ) -> WatchAirWidgetSnapshotDecision {
        let (selection, cached, removed) = cachedValidSnapshot(store: store)
        if removed {
            return .placeRemoved(selection, placesRoute(for: selection))
        }
        if let cached {
            return .snapshot(WatchAirFormatter.format(snapshot: cached, primaryPollutant: pollutant, now: now), selection)
        }
        if isPreview {
            return .previewPlaceholder
        }
        return .emptyNeedsRefresh(selection, WatchRoute.air(placeID: selection.id, pollutant: pollutant))
    }

    /// WidgetKit may network-refresh saved places with explicit saved coordinates or address.
    /// For `.currentLocation`, WidgetKit MUST NOT refetch against an old response's echoed coordinate;
    /// it renders the Watch-local cached snapshot with freshness transitions until the Watch app obtains a fresh fix.
    public static func shouldRefreshInWidget(
        selection: WatchPlaceSelection,
        serverURL: String?
    ) -> Bool {
        guard let serverURL, !serverURL.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
            return false
        }
        switch selection {
        case .currentLocation:
            return false
        case .saved:
            return selection.savedCoordinate != nil || (selection.savedAddress?.isEmpty == false)
        }
    }

    /// Shared cached/in-flight loader for F1, F2 and F3. Refreshes through `coordinator` when allowed
    /// (deduplicating with every concurrent caller of the same identity), then re-reads the active
    /// selection and units after the `await` and discards a snapshot that no longer matches them.
    ///
    /// `fromPersistedCache` is `false` only when `coordinator.refresh` just returned the snapshot and it
    /// still matches the latest selection and units; every store read reports `true`.
    private static func loadValidSnapshot(
        store: WatchSnapshotStore,
        coordinator: WatchRefreshCoordinator?,
        serverURL: String?
    ) async -> (selection: WatchPlaceSelection, snapshot: WatchWeatherSnapshot?, fromPersistedCache: Bool, removed: Bool) {
        let initialState = store.selectionState()
        let selection = initialState.selection
        let units = store.units()
        var snapshot = initialState.isSelectionRemoved ? nil : store.snapshot(for: selection.id)
        var fromPersistedCache = true

        // A removed saved place is never fetched.
        if !initialState.isSelectionRemoved,
           shouldRefreshInWidget(selection: selection, serverURL: serverURL),
           let coordinator {
            if let refreshed = try? await coordinator.refresh(
                selection: selection,
                coordinate: selection.savedCoordinate,
                units: units,
                respectCrossProcessLease: true,
                retryAfterPeerFailure: false
            ) {
                snapshot = refreshed
                fromPersistedCache = false
            } else {
                snapshot = store.snapshot(for: selection.id)
            }
        }

        let latestState = store.selectionState()
        let latestSelection = latestState.selection
        if latestState.isSelectionRemoved {
            return (latestSelection, nil, true, true)
        }
        let latestUnits = store.units()
        if !isValidSnapshot(snapshot, for: latestSelection, units: latestUnits) {
            let reloaded = store.snapshot(for: latestSelection.id)
            snapshot = isValidSnapshot(reloaded, for: latestSelection, units: latestUnits) ? reloaded : nil
            fromPersistedCache = true
        }
        return (latestSelection, snapshot, fromPersistedCache, false)
    }

    // MARK: - F1 departure

    public static func buildTimeline(
        store: WatchSnapshotStore,
        coordinator: WatchRefreshCoordinator?,
        serverURL: String?,
        now: @Sendable () -> Date = { Date() }
    ) async -> [WatchWidgetTimelineEntryData] {
        let loaded = await loadValidSnapshot(store: store, coordinator: coordinator, serverURL: serverURL)
        if loaded.removed {
            return [WatchWidgetTimelineEntryData(
                date: now(),
                selection: loaded.selection,
                presentation: nil,
                route: placesRoute(for: loaded.selection),
                placeRemoved: true
            )]
        }
        return entries(selection: loaded.selection, snapshot: loaded.snapshot, now: now())
    }

    public static func entries(
        selection: WatchPlaceSelection,
        snapshot: WatchWeatherSnapshot?,
        now: Date
    ) -> [WatchWidgetTimelineEntryData] {
        guard let snapshot else {
            let route = WatchRoute.today(placeID: selection.id, metric: .temperature)
            return [WatchWidgetTimelineEntryData(date: now, selection: selection, presentation: nil, route: route)]
        }

        let dates = transitionDates(from: now) { cursor in
            snapshot.nextFreshnessTransition(after: cursor)
        }
        return dates.map { entryDate in
            let presentation = WatchDepartureFormatter.format(snapshot: snapshot, now: entryDate)
            return WatchWidgetTimelineEntryData(
                date: entryDate,
                selection: selection,
                presentation: presentation,
                route: presentation.route
            )
        }
    }

    // MARK: - F2 rain

    public static func buildRainTimeline(
        store: WatchSnapshotStore,
        coordinator: WatchRefreshCoordinator?,
        serverURL: String?,
        now: @Sendable () -> Date = { Date() }
    ) async -> [WatchRainTimelineEntryData] {
        let loaded = await loadValidSnapshot(store: store, coordinator: coordinator, serverURL: serverURL)
        if loaded.removed {
            return [WatchRainTimelineEntryData(
                date: now(),
                selection: loaded.selection,
                presentation: nil,
                route: placesRoute(for: loaded.selection),
                placeRemoved: true
            )]
        }
        return rainEntries(
            selection: loaded.selection,
            snapshot: loaded.snapshot,
            now: now(),
            fromPersistedCache: loaded.fromPersistedCache
        )
    }

    /// - Parameter fromPersistedCache: see `WatchRainFormatter.format`; stored copies default to `true`.
    public static func rainEntries(
        selection: WatchPlaceSelection,
        snapshot: WatchWeatherSnapshot?,
        now: Date,
        fromPersistedCache: Bool = true
    ) -> [WatchRainTimelineEntryData] {
        guard let snapshot else {
            let route = WatchRoute.rain(placeID: selection.id, intervalID: nil)
            return [WatchRainTimelineEntryData(date: now, selection: selection, presentation: nil, route: route)]
        }
        let dates = transitionDates(from: now) { cursor in
            WatchRainFormatter.nextTransition(snapshot: snapshot, now: cursor, fromPersistedCache: fromPersistedCache)
        }
        return dates.map { entryDate in
            let presentation = WatchRainFormatter.format(
                snapshot: snapshot,
                now: entryDate,
                fromPersistedCache: fromPersistedCache
            )
            return WatchRainTimelineEntryData(
                date: entryDate,
                selection: selection,
                presentation: presentation,
                route: presentation.route
            )
        }
    }

    // MARK: - F3 air

    public static func buildAirTimeline(
        store: WatchSnapshotStore,
        coordinator: WatchRefreshCoordinator?,
        serverURL: String?,
        pollutant: WatchPollutant,
        now: @Sendable () -> Date = { Date() }
    ) async -> [WatchAirTimelineEntryData] {
        let loaded = await loadValidSnapshot(store: store, coordinator: coordinator, serverURL: serverURL)
        if loaded.removed {
            return [WatchAirTimelineEntryData(
                date: now(),
                selection: loaded.selection,
                pollutant: pollutant,
                presentation: nil,
                route: placesRoute(for: loaded.selection),
                placeRemoved: true
            )]
        }
        return airEntries(selection: loaded.selection, snapshot: loaded.snapshot, pollutant: pollutant, now: now())
    }

    public static func airEntries(
        selection: WatchPlaceSelection,
        snapshot: WatchWeatherSnapshot?,
        pollutant: WatchPollutant,
        now: Date
    ) -> [WatchAirTimelineEntryData] {
        guard let snapshot else {
            let route = WatchRoute.air(placeID: selection.id, pollutant: pollutant)
            return [WatchAirTimelineEntryData(date: now, selection: selection, pollutant: pollutant, presentation: nil, route: route)]
        }
        let dates = transitionDates(from: now) { cursor in
            WatchAirFormatter.nextTransition(snapshot: snapshot, primaryPollutant: pollutant, now: cursor)
        }
        return dates.map { entryDate in
            let presentation = WatchAirFormatter.format(snapshot: snapshot, primaryPollutant: pollutant, now: entryDate)
            return WatchAirTimelineEntryData(
                date: entryDate,
                selection: selection,
                pollutant: pollutant,
                presentation: presentation,
                route: presentation.route
            )
        }
    }

    /// `now` followed by strictly increasing transitions, bounded by `maximumEntries`.
    private static func transitionDates(from now: Date, next: (Date) -> Date?) -> [Date] {
        var dates: [Date] = [now]
        var cursor = now
        while dates.count < maximumEntries, let transition = next(cursor), transition > cursor {
            dates.append(transition)
            cursor = transition
        }
        return dates
    }
}
