import Foundation

/// One-tap recovery actions offered by W5 recovery states.
public enum WatchRecoveryAction: String, Equatable, Sendable {
    /// 다시 시도: refresh the selected place.
    case retry
    /// 장소 선택: open W4.
    case choosePlace
    /// 현재 위치 사용: select the Watch's own location and refresh.
    case useCurrentLocation

    public var title: String {
        switch self {
        case .retry: "다시 시도"
        case .choosePlace: "장소 선택"
        case .useCurrentLocation: "현재 위치 사용"
        }
    }
}

/// W5 recovery state. Offline, denied, no-fix and unknown failures stay distinct.
public enum WatchRecoveryKind: Equatable, Sendable {
    /// The Watch-selected saved place was removed by a phone catalog update.
    case placeRemoved
    case locationDenied
    case locationRestricted
    case locationServicesDisabled
    case locationAuthorizationTimedOut
    case locationNoFix
    /// Refresh failed; a same-place cache still has at least one valid metric.
    case offlineCached
    /// Refresh failed; the cached rain forecast is still reusable but has no interval in the next six
    /// hours (W2 shows 예보 범위 밖). Nothing has expired.
    case offlineOutOfCoverage
    /// Refresh failed; the same-place cache has no metric left within its validity.
    case offlineExpired
    /// Refresh failed and there is no cache for the selected place (or, per metric, the cache never
    /// carried that metric's record).
    case offlineNoCache
    case unconfiguredServer
}

/// Whether a same-place cache can still display anything.
public enum WatchCacheValidity: Equatable, Sendable {
    /// No cache, or no record of the metric in it (never received, not expired).
    case none
    /// At least one metric is within its own validity (current reading ≤ 3 h, an unexpired forecast
    /// row, or a pollutant reading ≤ 3 h).
    case valid
    /// The rain forecast is still reusable, but none of its intervals reaches the next six hours yet.
    case outOfCoverage
    case expired
}

/// The metric a W5 recovery card is shown on. Validity, source and reference time come from that
/// metric's own record: W1 the departure temperature, W2 the rain forecast, W3 the selected pollutant.
public enum WatchRecoveryMetric: Hashable, Sendable {
    /// W1: the current temperature reading.
    case departure
    /// W2: the hourly rain forecast.
    case rain
    /// W3: the given pollutant reading.
    case air(WatchPollutant)
}

public struct WatchRecoveryPresentation: Equatable, Sendable {
    public let kind: WatchRecoveryKind
    public let title: String
    public let detail: String
    /// The actual place the shown data belongs to (`이전 위치 · 성수동`), when there is cached data.
    public let placeLine: String?
    /// Source and reference time of the shown metric's cached record (`기상청 · 오전 8시 관측 · 오전 8시 12분 저장`,
    /// `기상청 · 05시 발표 · …` on W2, `에어코리아 · 오전 9시 관측 · …` on W3).
    public let sourceTimeLine: String?
    /// Extra guidance when no recovery action fits (empty catalog, settings path).
    public let guidance: String?
    public let primaryAction: WatchRecoveryAction
    public let secondaryActions: [WatchRecoveryAction]
    public let voiceOverText: String

    public var actions: [WatchRecoveryAction] { [primaryAction] + secondaryActions }
}

/// Pure derivation of the W5 recovery state from the session state.
public enum WatchRecoveryPlanner {
    public static let emptyCatalogGuidance = "iPhone 오늘날씨 앱에서 장소를 추가하면 워치에 동기화됩니다."

    /// - Parameters:
    ///   - selection: the explicit Watch selection.
    ///   - isSelectionRemoved: the phone catalog no longer lists `selection`.
    ///   - savedPlaces: the synced catalog (W4 list).
    ///   - failure: the last refresh failure, if any.
    ///   - snapshot: the cache for `selection`, already checked against place, units and air standard.
    ///   - metric: the screen showing the card; validity and the source/time line come from its record.
    public static func make(
        selection: WatchPlaceSelection,
        isSelectionRemoved: Bool,
        savedPlaces: [WatchSavedPlace],
        failure: WatchAppFailureState?,
        snapshot: WatchWeatherSnapshot?,
        fromPersistedCache: Bool,
        now: Date,
        metric: WatchRecoveryMetric = .departure
    ) -> WatchRecoveryPresentation? {
        let hasSavedPlaces = !savedPlaces.isEmpty
        if isSelectionRemoved {
            let otherPlaces = savedPlaces.contains { $0.id != selection.id }
            let detail = "선택한 장소 ‘\(selection.displayName)’이(가) iPhone 장소 목록에서 삭제되었습니다. 현재 위치를 사용하거나 다른 장소를 선택하세요."
            return presentation(
                kind: .placeRemoved,
                title: "선택한 장소 삭제됨",
                detail: otherPlaces ? detail : "선택한 장소 ‘\(selection.displayName)’이(가) iPhone 장소 목록에서 삭제되었습니다. 현재 위치를 사용하세요.",
                placeLine: nil,
                sourceTimeLine: nil,
                guidance: otherPlaces ? nil : emptyCatalogGuidance,
                primary: .useCurrentLocation,
                secondary: otherPlaces ? [.choosePlace] : []
            )
        }
        guard let failure else { return nil }

        switch failure {
        case .locationDenied, .locationRestricted, .locationServicesDisabled, .locationAuthorizationTimedOut:
            let kind: WatchRecoveryKind = switch failure {
            case .locationDenied: .locationDenied
            case .locationRestricted: .locationRestricted
            case .locationServicesDisabled: .locationServicesDisabled
            default: .locationAuthorizationTimedOut
            }
            let cache = cacheLines(selection: selection, snapshot: snapshot, metric: metric, fromPersistedCache: fromPersistedCache, now: now)
            return presentation(
                kind: kind,
                title: failure.title,
                detail: failure.detail,
                placeLine: cache.placeLine,
                sourceTimeLine: cache.sourceTimeLine,
                guidance: hasSavedPlaces ? nil : emptyCatalogGuidance,
                primary: hasSavedPlaces ? .choosePlace : .retry,
                secondary: hasSavedPlaces ? [.retry] : []
            )
        case .locationNoFix:
            let cache = cacheLines(selection: selection, snapshot: snapshot, metric: metric, fromPersistedCache: fromPersistedCache, now: now)
            return presentation(
                kind: .locationNoFix,
                title: failure.title,
                detail: failure.detail,
                placeLine: cache.placeLine,
                sourceTimeLine: cache.sourceTimeLine,
                guidance: hasSavedPlaces ? nil : emptyCatalogGuidance,
                primary: .retry,
                secondary: hasSavedPlaces ? [.choosePlace] : []
            )
        case .unconfiguredServer:
            return presentation(
                kind: .unconfiguredServer,
                title: failure.title,
                detail: failure.detail,
                placeLine: nil,
                sourceTimeLine: nil,
                guidance: nil,
                primary: .retry,
                secondary: [.choosePlace]
            )
        case .networkUnavailable:
            let validity = cacheValidity(snapshot: snapshot, metric: metric, fromPersistedCache: fromPersistedCache, now: now)
            let cache = cacheLines(selection: selection, snapshot: snapshot, metric: metric, fromPersistedCache: fromPersistedCache, now: now)
            switch validity {
            case .valid:
                return presentation(
                    kind: .offlineCached,
                    title: "저장된 날씨",
                    detail: "연결할 수 없어 저장된 자료를 표시합니다. 유효기간이 지난 값은 숨깁니다.",
                    placeLine: cache.placeLine,
                    sourceTimeLine: cache.sourceTimeLine,
                    guidance: nil,
                    primary: .retry,
                    secondary: [.choosePlace]
                )
            case .outOfCoverage:
                return presentation(
                    kind: .offlineOutOfCoverage,
                    title: "다음 6시간 예보 없음",
                    detail: "연결할 수 없고, 저장된 예보에는 다음 6시간 구간이 없습니다.",
                    placeLine: cache.placeLine,
                    sourceTimeLine: cache.sourceTimeLine,
                    guidance: nil,
                    primary: .retry,
                    secondary: [.choosePlace]
                )
            case .expired:
                return presentation(
                    kind: .offlineExpired,
                    title: "갱신 필요",
                    detail: "저장된 자료의 유효기간이 지났습니다. 연결을 확인한 뒤 다시 시도하세요.",
                    placeLine: cache.placeLine,
                    sourceTimeLine: cache.sourceTimeLine,
                    guidance: nil,
                    primary: .retry,
                    secondary: [.choosePlace]
                )
            case .none:
                return presentation(
                    kind: .offlineNoCache,
                    title: failure.title,
                    detail: "저장된 자료가 없습니다. 연결 상태를 확인한 뒤 다시 시도하세요.",
                    placeLine: nil,
                    sourceTimeLine: nil,
                    guidance: nil,
                    primary: .retry,
                    secondary: [.choosePlace]
                )
            }
        }
    }

    /// Whether any metric of `snapshot` is still within its own validity at `now`, by priority:
    /// `.valid` > `.outOfCoverage` > `.expired` > `.none` (no record at all).
    public static func cacheValidity(
        snapshot: WatchWeatherSnapshot?,
        fromPersistedCache: Bool,
        now: Date
    ) -> WatchCacheValidity {
        let metrics: [WatchRecoveryMetric] = [.departure, .rain] + WatchPollutant.allCases.map { .air($0) }
        let each = metrics.map { cacheValidity(snapshot: snapshot, metric: $0, fromPersistedCache: fromPersistedCache, now: now) }
        for validity in [WatchCacheValidity.valid, .outOfCoverage, .expired] where each.contains(validity) {
            return validity
        }
        return .none
    }

    /// `metric`'s own record in `snapshot`: `.none` when the snapshot never carried it (no current
    /// temperature; no rain rows; no grade or concentration for the pollutant), otherwise `.valid` or
    /// `.expired` by that record's validity at `now`; rain whose reusable rows all start after the
    /// six-hour window is `.outOfCoverage`.
    public static func cacheValidity(
        snapshot: WatchWeatherSnapshot?,
        metric: WatchRecoveryMetric,
        fromPersistedCache: Bool,
        now: Date
    ) -> WatchCacheValidity {
        guard let snapshot else { return .none }
        switch metric {
        case .departure:
            guard snapshot.departure.currentTemperature != nil else { return .none }
            return snapshot.freshness(at: now) == .expired ? .expired : .valid
        case .rain:
            switch WatchRainFormatter.format(snapshot: snapshot, now: now, fromPersistedCache: fromPersistedCache).status {
            case .empty: return .none
            case .normal: return .valid
            case .outOfCoverage: return .outOfCoverage
            case .expired: return .expired
            }
        case .air(let pollutant):
            guard let reading = snapshot.air?.reading(for: pollutant),
                  reading.grade != nil || reading.concentration != nil else { return .none }
            let freshness = WatchFreshness.evaluate(observedAt: reading.observedAt, fetchedAt: snapshot.fetchedAt, now: now)
            return freshness == .expired ? .expired : .valid
        }
    }

    /// `이전 위치 · 성수동` for a current-location cache, `저장된 장소 · 합정동` for a saved one.
    public static func placeLine(selection: WatchPlaceSelection, snapshot: WatchWeatherSnapshot) -> String {
        let name = snapshot.resolvedName.isEmpty ? selection.displayName : snapshot.resolvedName
        return selection.isCurrentLocation ? "이전 위치 · \(name)" : "저장된 장소 · \(name)"
    }

    /// Source and reference times of `metric`'s own record, and the last successful transfer, which is
    /// never presented as an observation or issue time:
    /// - `.departure`: the provider and the temperature observation time (관측 시각 미상 otherwise);
    /// - `.rain`: the provider and the W2 rain issue line (`05시 발표`, `일부 발표 시각 미상 · 05시 발표`,
    ///   발표 시각 미상);
    /// - `.air`: the air-quality source (출처 미상 when the air record names none; the weather provider
    ///   is never substituted) and the selected pollutant's observation time.
    public static func sourceTimeLine(
        snapshot: WatchWeatherSnapshot,
        metric: WatchRecoveryMetric = .departure,
        fromPersistedCache: Bool = true,
        now: Date
    ) -> String {
        let zone = snapshot.placeTimeZone
        var parts: [String] = []
        switch metric {
        case .departure:
            if let source = sourceName(snapshot.source) { parts.append(source) }
            parts.append(observationText(snapshot.departure.temperatureObservedAt, now: now, timeZone: zone))
        case .rain:
            if let source = sourceName(snapshot.source) { parts.append(source) }
            parts.append(WatchRainFormatter.format(
                snapshot: snapshot,
                now: now,
                fromPersistedCache: fromPersistedCache
            ).detailIssueTimeText)
        case .air(let pollutant):
            parts.append(WatchAirFormatter.format(snapshot: snapshot, primaryPollutant: pollutant, now: now).sourceText ?? "출처 미상")
            parts.append(observationText(snapshot.air?.reading(for: pollutant)?.observedAt, now: now, timeZone: zone))
        }
        parts.append("\(clockText(snapshot.fetchedAt, now: now, timeZone: zone)) 저장")
        return parts.joined(separator: " · ")
    }

    private static func observationText(_ observedAt: Date?, now: Date, timeZone: TimeZone) -> String {
        observedAt.map { "\(clockText($0, now: now, timeZone: timeZone)) 관측" } ?? "관측 시각 미상"
    }

    public static func sourceName(_ source: WatchWeatherSource) -> String? {
        switch source {
        case .kma: "기상청"
        case .vc: "Visual Crossing"
        case .unknown: nil
        }
    }

    /// `오전 8시 12분`, prefixed with `12월 4일 ` when not on `now`'s civil date in `timeZone`.
    public static func clockText(_ date: Date, now: Date, timeZone: TimeZone) -> String {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = timeZone
        let comps = calendar.dateComponents([.month, .day, .hour, .minute], from: date)
        let hour24 = comps.hour ?? 0
        let minute = comps.minute ?? 0
        let period = hour24 < 12 ? "오전" : "오후"
        let hour12 = hour24 == 0 ? 12 : (hour24 > 12 ? hour24 - 12 : hour24)
        var text = minute == 0 ? "\(period) \(hour12)시" : "\(period) \(hour12)시 \(minute)분"
        if !calendar.isDate(date, inSameDayAs: now) {
            text = "\(comps.month ?? 0)월 \(comps.day ?? 0)일 " + text
        }
        return text
    }

    private static func cacheLines(
        selection: WatchPlaceSelection,
        snapshot: WatchWeatherSnapshot?,
        metric: WatchRecoveryMetric,
        fromPersistedCache: Bool,
        now: Date
    ) -> (placeLine: String?, sourceTimeLine: String?) {
        // A metric the cache never carried has no place, source or time to state.
        guard let snapshot,
              cacheValidity(snapshot: snapshot, metric: metric, fromPersistedCache: fromPersistedCache, now: now) != .none else {
            return (nil, nil)
        }
        return (
            placeLine(selection: selection, snapshot: snapshot),
            sourceTimeLine(snapshot: snapshot, metric: metric, fromPersistedCache: fromPersistedCache, now: now)
        )
    }

    private static func presentation(
        kind: WatchRecoveryKind,
        title: String,
        detail: String,
        placeLine: String?,
        sourceTimeLine: String?,
        guidance: String?,
        primary: WatchRecoveryAction,
        secondary: [WatchRecoveryAction]
    ) -> WatchRecoveryPresentation {
        let spoken = [title, placeLine, sourceTimeLine, detail, guidance].compactMap { $0 }
        return WatchRecoveryPresentation(
            kind: kind,
            title: title,
            detail: detail,
            placeLine: placeLine,
            sourceTimeLine: sourceTimeLine,
            guidance: guidance,
            primaryAction: primary,
            secondaryActions: secondary,
            voiceOverText: spoken.joined(separator: ", ")
        )
    }
}
