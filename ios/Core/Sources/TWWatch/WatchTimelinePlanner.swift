import Foundation

public enum WatchWidgetSnapshotDecision: Equatable, Sendable {
    case snapshot(WatchDeparturePresentation, WatchPlaceSelection)
    case previewPlaceholder
    case emptyNeedsRefresh(WatchPlaceSelection, WatchRoute)
}

public struct WatchWidgetTimelineEntryData: Equatable, Sendable {
    public let date: Date
    public let selection: WatchPlaceSelection
    public let presentation: WatchDeparturePresentation?
    public let route: WatchRoute

    public init(
        date: Date,
        selection: WatchPlaceSelection,
        presentation: WatchDeparturePresentation?,
        route: WatchRoute
    ) {
        self.date = date
        self.selection = selection
        self.presentation = presentation
        self.route = route
    }
}

/// Pure WidgetKit snapshot and timeline planning shared with `TodayWeatherWatchWidget`.
public enum WatchTimelinePlanner {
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

    /// Non-preview empty caches return `.emptyNeedsRefresh` (`갱신 필요`);
    /// gallery previews (`isPreview == true`) return `.previewPlaceholder`.
    public static func snapshotDecision(
        store: WatchSnapshotStore,
        isPreview: Bool,
        now: Date
    ) -> WatchWidgetSnapshotDecision {
        let selection = store.selectedPlace()
        let activeUnits = store.units()
        if let cached = store.snapshot(for: selection.id),
           isValidSnapshot(cached, for: selection, units: activeUnits) {
            let presentation = WatchDepartureFormatter.format(snapshot: cached, now: now)
            return .snapshot(presentation, selection)
        }
        if isPreview {
            return .previewPlaceholder
        }
        let route = WatchRoute.today(placeID: selection.id, metric: .temperature)
        return .emptyNeedsRefresh(selection, route)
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

    public static func buildTimeline(
        store: WatchSnapshotStore,
        coordinator: WatchRefreshCoordinator?,
        serverURL: String?,
        now: @Sendable () -> Date = { Date() }
    ) async -> [WatchWidgetTimelineEntryData] {
        let selection = store.selectedPlace()
        let units = store.units()
        var snapshot = store.snapshot(for: selection.id)

        if shouldRefreshInWidget(selection: selection, serverURL: serverURL),
           let coordinator {
            if let refreshed = try? await coordinator.refresh(
                selection: selection,
                coordinate: selection.savedCoordinate,
                units: units,
                respectCrossProcessLease: true,
                retryAfterPeerFailure: false
            ) {
                snapshot = refreshed
            } else {
                snapshot = store.snapshot(for: selection.id)
            }
        }

        let latestSelection = store.selectedPlace()
        let latestUnits = store.units()
        if !isValidSnapshot(snapshot, for: latestSelection, units: latestUnits) {
            let reloaded = store.snapshot(for: latestSelection.id)
            snapshot = isValidSnapshot(reloaded, for: latestSelection, units: latestUnits) ? reloaded : nil
        }

        return entries(selection: latestSelection, snapshot: snapshot, now: now())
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

        var dates: [Date] = [now]
        var cursor = now
        while let transition = WatchFreshness.nextTransition(
            observedAt: snapshot.departure.temperatureObservedAt,
            now: cursor
        ) {
            dates.append(transition)
            cursor = transition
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
}
