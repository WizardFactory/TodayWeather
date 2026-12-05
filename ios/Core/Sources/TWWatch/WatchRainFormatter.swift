import Foundation

public enum WatchRainStatus: String, Equatable, Sendable {
    /// At least one reusable forecast interval overlaps the six-hour window (W2 lists its rows). F2
    /// names one only when it is bounded or its own time is inside the window; otherwise
    /// `highlightedIntervalID` is `nil` and F2 points to the W2 detail.
    case normal
    /// No usable rain rows: shown as 자료 없음, never as dry.
    case empty
    /// Reusable rows exist, but none overlaps the six-hour window yet.
    case outOfCoverage
    /// No reusable row covers the window or anything after it: its cycle can no longer be reused or
    /// every row has ended. 갱신 필요.
    case expired
}

public enum WatchRainSlotKind: Equatable, Sendable {
    case known(Int)
    case unavailable
    /// A span of the window that no source interval covers.
    case outOfCoverage
}

public struct WatchRainSlot: Equatable, Sendable, Identifiable {
    public let id: String
    /// The source interval, or `nil` for an uncovered gap.
    public let intervalID: String?
    public let start: Date
    public let end: Date
    public let cadence: WatchRainSourceCadence?
    public let timeLabel: String
    /// The hours a VC slot's value aggregates (`22–내일 01시 집계`); `nil` for bounded rows and gaps.
    public let aggregationText: String?
    /// The row's own issue time (`23시 발표`) or 발표 시각 미상, only when the window's rows do not
    /// all share one; `nil` otherwise and for gaps.
    public let issueText: String?
    public let valueText: String
    public let kind: WatchRainSlotKind
    public let isHighlighted: Bool
    public let isFocused: Bool
    public let voiceOverText: String
}

public struct WatchRainPresentation: Equatable, Sendable {
    public let status: WatchRainStatus
    public let placeName: String
    /// Window rows in chronological order, including explicit uncovered gaps.
    public let slots: [WatchRainSlot]
    public let highlightedIntervalID: String?
    /// The slot W2 scrolls to: the routed interval when it is still shown, else the highlight.
    public let focusedSlotID: String?
    public let rectangularPrimary: String
    public let rectangularSecondary: String?
    /// F2 issue time: the named row's own (`nil` when it has none, e.g. VC); never another row's.
    public let issueTimeText: String?
    /// W2 issue line covering every listed row: one time, several (`13시 발표 · 23시 발표`),
    /// 발표 시각 미상, or `일부 발표 시각 미상 · 23시 발표` when only some rows have one.
    public let detailIssueTimeText: String
    public let windowText: String
    /// F2 grouped VoiceOver: place, interval, probability or state, issue time or expiry.
    public let voiceOverText: String
    public let detailVoiceOverText: String
    public let route: WatchRoute
}

/// Formats F2 rain complications and W2 rows for the next six hours in the place's time zone.
///
/// Labels name forecast intervals and probabilities only; they never promise an onset.
public enum WatchRainFormatter {
    public static let windowDuration: TimeInterval = 6 * 3_600
    /// Uncovered spans shorter than this (e.g. the minutes before the first hourly row) get no row.
    public static let minimumGapDuration: TimeInterval = 30 * 60
    /// Unattributed cycles (VC) are reused for one hour after a live fetch in the same presentation
    /// context. A persisted copy (store, cold app launch, widget snapshot) is never reused.
    public static let unattributedCycleMaxAge: TimeInterval = 3_600
    /// Attributed KMA cycles are reused for twelve hours after their issue time. Each row is judged
    /// by its own cycle, so an ended row from an older cycle never expires the current one.
    public static let attributedCycleMaxAge: TimeInterval = 12 * 3_600

    /// - Parameter fromPersistedCache: `true` when `snapshot` was read back from storage rather than
    ///   just returned by a live refresh. An unattributed cycle read from storage formats as `.expired`.
    public static func format(
        snapshot: WatchWeatherSnapshot,
        now: Date,
        focusedIntervalID: String? = nil,
        fromPersistedCache: Bool = false
    ) -> WatchRainPresentation {
        let clock = LocalClock(timeZone: snapshot.placeTimeZone, now: now)
        let placeName = snapshot.resolvedName.isEmpty ? snapshot.selection.displayName : snapshot.resolvedName
        let evaluation = evaluate(snapshot: snapshot, now: now, fromPersistedCache: fromPersistedCache)
        let rain = snapshot.rain

        let highlighted = evaluation.status == .normal ? highlight(evaluation.highlightCandidates) : nil
        let windowIssues: [Date?] = rain.map { rain in evaluation.windowIntervals.map { cycleIssue(of: $0, in: rain) } } ?? []
        // F2 states only the named row's own issue time, never one borrowed from another row. With no
        // named row it states one only when every listed row has one (the oldest).
        let issueDate: Date? = if evaluation.status != .normal {
            evaluation.issueDate
        } else if let highlighted, let rain {
            cycleIssue(of: highlighted, in: rain)
        } else if !windowIssues.isEmpty, windowIssues.allSatisfy({ $0 != nil }) {
            windowIssues.compactMap { $0 }.min()
        } else {
            nil
        }
        let issueText = issueDate.map { clock.issueLabel($0) }
        let spokenIssue = issueDate.map { clock.spokenIssueLabel($0) } ?? "발표 시각 미상"

        guard evaluation.status == .normal else {
            let detailIssueText = issueText ?? "발표 시각 미상"
            let primary: String
            let spokenState: String
            switch evaluation.status {
            case .expired:
                primary = "갱신 필요"
                spokenState = "강수 예보 만료, 갱신 필요"
            case .outOfCoverage:
                primary = "예보 범위 밖"
                spokenState = "강수 예보 범위 밖"
            case .empty, .normal:
                primary = "강수 자료 없음"
                spokenState = "강수 자료 없음"
            }
            return WatchRainPresentation(
                status: evaluation.status,
                placeName: placeName,
                slots: [],
                highlightedIntervalID: nil,
                focusedSlotID: nil,
                rectangularPrimary: primary,
                rectangularSecondary: placeName,
                issueTimeText: evaluation.status == .empty ? nil : issueText,
                detailIssueTimeText: detailIssueText,
                windowText: "다음 6시간",
                voiceOverText: "\(placeName), \(spokenState).",
                detailVoiceOverText: "\(placeName), 시간별 강수, \(spokenState).",
                route: WatchRoute.rain(placeID: snapshot.placeID, intervalID: nil)
            )
        }

        let windowEnd = now.addingTimeInterval(windowDuration)
        var drafts: [SlotDraft] = []
        var cursor = now
        for interval in evaluation.windowIntervals {
            if interval.coverageStart.timeIntervalSince(cursor) >= minimumGapDuration {
                drafts.append(.gap(start: cursor, end: interval.coverageStart, leading: cursor == now, trailing: false))
            }
            drafts.append(.interval(interval))
            cursor = max(cursor, interval.coverageEnd)
        }
        if windowEnd.timeIntervalSince(cursor) >= minimumGapDuration {
            drafts.append(.gap(start: cursor, end: windowEnd, leading: cursor == now, trailing: true))
        }

        let detailIssue = windowIssueSummary(windowIssues, clock: clock)
        // Per-row issue times only when the listed rows do not all share one issue state.
        let showsRowIssues = Set(windowIssues).count > 1
        let slotIDs = drafts.map(\.id)
        // Without a nameable row, W2 opens on the first listed row the window overlaps.
        let defaultFocus = highlighted?.id ?? evaluation.windowIntervals.first?.id
        let focusedSlotID = focusedIntervalID.flatMap { slotIDs.contains($0) ? $0 : nil } ?? defaultFocus
        let slots = drafts.map { draft in
            draft.slot(
                clock: clock,
                highlightedID: highlighted?.id,
                focusedID: focusedSlotID,
                rowIssue: showsRowIssues ? { interval in rain.map { cycleIssue(of: interval, in: $0) } ?? nil } : nil
            )
        }
        let detailParts = [placeName, "시간별 강수", detailIssue.spoken] + slots.map(\.voiceOverText)
        let secondaryWithIssue = issueText.map { "\(placeName) · \($0)" } ?? placeName

        let primary: String
        let secondary: String
        let voiceOver: String
        if let highlighted {
            let highlightedLabel = clock.label(for: highlighted)
            let highlightedValue = valueText(highlighted.probability)
            let spokenPoint = clock.spokenTime(for: highlighted)
            let spokenValue = spokenProbability(highlighted.probability)
            if let aggregation = clock.aggregationLabel(for: highlighted),
               let spokenAggregation = clock.spokenAggregation(for: highlighted) {
                // A VC slot's value aggregates neighbouring hours; F2 says so in text and speech.
                primary = "\(highlightedLabel) 집계 · 강수 \(highlightedValue)"
                secondary = "\(secondaryWithIssue) · \(aggregation)"
                voiceOver = "\(placeName), 강수 확률, \(spokenPoint), \(spokenAggregation), \(spokenValue), \(spokenIssue)."
            } else {
                primary = "\(highlightedLabel) · 강수 \(highlightedValue)"
                secondary = secondaryWithIssue
                voiceOver = "\(placeName), 강수 확률, \(spokenPoint) \(spokenValue), \(spokenIssue)."
            }
        } else {
            // Only VC slots whose own time lies past the window overlap it: W2 lists them, but F2
            // names neither that time nor its value as the next six hours' forecast.
            primary = "6시간 경계 집계 · 상세 확인"
            secondary = secondaryWithIssue
            voiceOver = "\(placeName), 다음 6시간 경계에 걸친 강수 집계 구간 있음, 상세 확인, \(spokenIssue)."
        }

        return WatchRainPresentation(
            status: .normal,
            placeName: placeName,
            slots: slots,
            highlightedIntervalID: highlighted?.id,
            focusedSlotID: focusedSlotID,
            rectangularPrimary: primary,
            rectangularSecondary: secondary,
            issueTimeText: issueText,
            detailIssueTimeText: detailIssue.text,
            windowText: "다음 6시간",
            voiceOverText: voiceOver,
            detailVoiceOverText: detailParts.joined(separator: ", ") + ".",
            route: WatchRoute.rain(placeID: snapshot.placeID, intervalID: highlighted?.id ?? focusedSlotID)
        )
    }

    /// The earliest upcoming instant at which F2/W2 output changes, or `nil` when it never will (empty,
    /// or no row can be reused again). A window held only by lapsed-cycle rows reads `.expired` until
    /// those rows end, after which a still-reusable later row can return it to `.normal`.
    ///
    /// Derived from `format` itself: of the instants at which output can change, it returns the first
    /// whose formatted output differs from the output at `now`, so no candidate that changes nothing
    /// becomes a timeline entry. Candidates per interval: its coverage or own time entering the window
    /// (`coverageStart`/`displayTime` - 6 h + 1 s), a leading gap vanishing (`coverageStart` - 30 min
    /// + 1 s), a trailing gap appearing (`coverageEnd` + 30 min - 6 h), its coverage ending and its
    /// own cycle expiring; plus the local midnight that changes 내일 labels. Because overlaps are
    /// resolved at display time, every raw row bound and cycle expiry is such a point.
    public static func nextTransition(
        snapshot: WatchWeatherSnapshot,
        now: Date,
        fromPersistedCache: Bool = false
    ) -> Date? {
        guard let rain = snapshot.rain else { return nil }
        guard evaluate(snapshot: snapshot, now: now, fromPersistedCache: fromPersistedCache).status != .empty else {
            return nil
        }

        // Shown coverage starts and ends at raw row bounds, and changes when a row ends or its cycle
        // lapses; each such point may matter as itself, entering the window, ending a leading gap or
        // opening a trailing one.
        var points: Set<Date> = []
        for interval in rain.intervals where interval.end > now || interval.coverageEnd > now {
            points.formUnion([interval.start, interval.end, interval.displayTime, interval.coverageStart, interval.coverageEnd])
            if let expiry = cycleExpiry(of: interval, snapshot: snapshot, rain: rain, fromPersistedCache: fromPersistedCache) {
                points.insert(expiry)
            }
        }
        var candidates: Set<Date> = []
        for point in points {
            candidates.formUnion([
                point,
                point.addingTimeInterval(1 - windowDuration),
                point.addingTimeInterval(1 - minimumGapDuration),
                point.addingTimeInterval(minimumGapDuration - windowDuration),
            ])
        }
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = snapshot.placeTimeZone
        if let midnight = calendar.dateInterval(of: .day, for: now)?.end {
            candidates.insert(midnight)
        }

        let current = TransitionSignature(format(snapshot: snapshot, now: now, fromPersistedCache: fromPersistedCache))
        for candidate in candidates.filter({ $0 > now }).sorted() {
            let next = format(snapshot: snapshot, now: candidate, fromPersistedCache: fromPersistedCache)
            if TransitionSignature(next) != current {
                return candidate
            }
        }
        return nil
    }

    /// Everything a viewer can see or hear; a leading gap's start (always `now`) is excluded.
    struct TransitionSignature: Equatable {
        struct Slot: Equatable {
            let id: String
            let intervalID: String?
            let timeLabel: String
            let aggregationText: String?
            let issueText: String?
            let valueText: String
            let kind: WatchRainSlotKind
            let isHighlighted: Bool
            let isFocused: Bool
            let voiceOverText: String
        }

        let status: WatchRainStatus
        let slots: [Slot]
        let highlightedIntervalID: String?
        let focusedSlotID: String?
        let texts: [String?]
        let route: WatchRoute

        init(_ presentation: WatchRainPresentation) {
            status = presentation.status
            slots = presentation.slots.map {
                Slot(
                    id: $0.id,
                    intervalID: $0.intervalID,
                    timeLabel: $0.timeLabel,
                    aggregationText: $0.aggregationText,
                    issueText: $0.issueText,
                    valueText: $0.valueText,
                    kind: $0.kind,
                    isHighlighted: $0.isHighlighted,
                    isFocused: $0.isFocused,
                    voiceOverText: $0.voiceOverText
                )
            }
            highlightedIntervalID = presentation.highlightedIntervalID
            focusedSlotID = presentation.focusedSlotID
            texts = [
                presentation.placeName,
                presentation.rectangularPrimary,
                presentation.rectangularSecondary,
                presentation.issueTimeText,
                presentation.detailIssueTimeText,
                presentation.windowText,
                presentation.voiceOverText,
                presentation.detailVoiceOverText,
            ]
            route = presentation.route
        }
    }

    // MARK: - Evaluation

    private struct Evaluation {
        let status: WatchRainStatus
        /// Reusable intervals whose coverage overlaps the window, in window order (W2 rows).
        let windowIntervals: [WatchRainInterval]
        /// Window intervals F2 may name: bounded rows, or slots whose own time is inside the window.
        let highlightCandidates: [WatchRainInterval]
        /// Issue time for `.outOfCoverage` (the oldest among reusable rows ahead) and `.expired` (the
        /// newest cycle that lapsed); `nil` otherwise. `.normal` issue times come from the rows shown.
        let issueDate: Date?
    }

    private static func evaluate(snapshot: WatchWeatherSnapshot, now: Date, fromPersistedCache: Bool) -> Evaluation {
        guard let rain = snapshot.rain, !rain.intervals.isEmpty else {
            return Evaluation(status: .empty, windowIntervals: [], highlightCandidates: [], issueDate: nil)
        }
        let windowEnd = now.addingTimeInterval(windowDuration)
        func isReusable(_ interval: WatchRainInterval) -> Bool {
            cycleExpiry(of: interval, snapshot: snapshot, rain: rain, fromPersistedCache: fromPersistedCache)
                .map { now < $0 } ?? false
        }
        func oldestIssue(_ intervals: [WatchRainInterval]) -> Date? {
            intervals.compactMap { cycleIssue(of: $0, in: rain) }.min()
        }
        // Ended rows never matter; each remaining row stands or falls with its own cycle. Overlaps are
        // resolved only among reusable rows, so a coarse row hidden under a fine row of a lapsed cycle
        // shows again.
        let ahead = rain.intervals.filter { $0.end > now }
        let reusable = WatchSnapshotProjector.resolveOverlaps(ahead.filter(isReusable)).filter { $0.coverageEnd > now }
        let inWindow = reusable.filter { $0.coverageStart < windowEnd }
        let expired = Evaluation(
            status: .expired,
            windowIntervals: [],
            highlightCandidates: [],
            issueDate: rain.intervals.compactMap { cycleIssue(of: $0, in: rain) }.max()
        )
        guard !inWindow.isEmpty else {
            // Window rows whose cycle can no longer be reused need a refresh, not 범위 밖.
            if reusable.isEmpty || ahead.contains(where: { $0.start < windowEnd }) { return expired }
            return Evaluation(status: .outOfCoverage, windowIntervals: [], highlightCandidates: [], issueDate: oldestIssue(reusable))
        }
        // A VC slot aggregating hours that reach into the window is listed, but its own time may lie
        // past the window; F2 never names such a time as the next six hours' forecast.
        let candidates = inWindow.filter { $0.hasExplicitIntervalBounds || $0.displayTime < windowEnd }
        return Evaluation(status: .normal, windowIntervals: inWindow, highlightCandidates: candidates, issueDate: nil)
    }

    /// W2 issue line for the listed rows' own issue times (`nil` = 발표 시각 미상), oldest first.
    private static func windowIssueSummary(_ issues: [Date?], clock: LocalClock) -> (text: String, spoken: String) {
        let known = Array(Set(issues.compactMap { $0 })).sorted()
        var labels: [String] = []
        var spoken: [String] = []
        if issues.contains(where: { $0 == nil }) {
            labels.append(known.isEmpty ? "발표 시각 미상" : "일부 발표 시각 미상")
            spoken.append(labels[0])
        }
        for date in known {
            let label = clock.issueLabel(date)
            guard !labels.contains(label) else { continue }
            labels.append(label)
            spoken.append(clock.spokenIssueLabel(date))
        }
        if labels.isEmpty { return ("발표 시각 미상", "발표 시각 미상") }
        return (labels.joined(separator: " · "), spoken.joined(separator: ", "))
    }

    /// The row's own attributable issue time; a forecast attributed as a whole lends its issue time
    /// to rows without one.
    private static func cycleIssue(of interval: WatchRainInterval, in rain: WatchRainForecast) -> Date? {
        interval.issuedAt ?? (rain.hasAttributedForecastCycle ? rain.issuedAt : nil)
    }

    /// First instant at which the row's cycle can no longer be reused (one second past its maximum
    /// age), or `nil` when it can never be: an unattributed cycle (VC) read from storage.
    private static func cycleExpiry(
        of interval: WatchRainInterval,
        snapshot: WatchWeatherSnapshot,
        rain: WatchRainForecast,
        fromPersistedCache: Bool
    ) -> Date? {
        if let issue = cycleIssue(of: interval, in: rain) {
            return issue.addingTimeInterval(attributedCycleMaxAge + 1)
        }
        // No persistent unattributed fallback: a stored VC cycle cannot prove its age is reusable.
        return fromPersistedCache ? nil : snapshot.fetchedAt.addingTimeInterval(unattributedCycleMaxAge + 1)
    }

    /// Highest known probability above zero, else the earliest explicit 0%, else the earliest
    /// unavailable interval. "Earliest" is by the interval's own time (`displayTime`), fine before
    /// coarse, so a coarse row filling the minutes before the first fine row never wins a tie by
    /// naming a later hour.
    private static func highlight(_ intervals: [WatchRainInterval]) -> WatchRainInterval? {
        let ordered = intervals.sorted { lhs, rhs in
            if lhs.displayTime != rhs.displayTime { return lhs.displayTime < rhs.displayTime }
            return lhs.cadence == .hourly && rhs.cadence != .hourly
        }
        var best: WatchRainInterval?
        for interval in ordered {
            guard let value = interval.probability.knownValue, value > 0 else { continue }
            if let current = best?.probability.knownValue, current >= value { continue }
            best = interval
        }
        return best
            ?? ordered.first { $0.probability == .known(0) }
            ?? ordered.first { $0.probability == .unavailable }
    }

    static func valueText(_ probability: WatchRainProbability) -> String {
        switch probability {
        case .known(let value): "\(value)%"
        case .unavailable: "자료 없음"
        }
    }

    private static func spokenProbability(_ probability: WatchRainProbability) -> String {
        switch probability {
        case .known(let value): "\(value)퍼센트"
        case .unavailable: "자료 없음"
        }
    }

    // MARK: - Slots

    private enum SlotDraft {
        case interval(WatchRainInterval)
        case gap(start: Date, end: Date, leading: Bool, trailing: Bool)

        /// A leading gap starts at `now`, so it is identified by its end to stay stable as time passes.
        var id: String {
            switch self {
            case .interval(let interval): interval.id
            case .gap(_, let end, true, _): "gap-until-\(WatchRainInterval.epochKey(end))"
            case .gap(let start, _, false, _): "gap-\(WatchRainInterval.epochKey(start))"
            }
        }

        /// - Parameter rowIssue: the row's own issue time when rows show theirs, else `nil`.
        func slot(
            clock: LocalClock,
            highlightedID: String?,
            focusedID: String?,
            rowIssue: ((WatchRainInterval) -> Date?)?
        ) -> WatchRainSlot {
            switch self {
            case .interval(let interval):
                let kind: WatchRainSlotKind = switch interval.probability {
                case .known(let value): .known(value)
                case .unavailable: .unavailable
                }
                let spokenValue = switch interval.probability {
                case .known(let value): "강수 확률 \(value)퍼센트"
                case .unavailable: "강수 확률 자료 없음"
                }
                let spokenAggregation = clock.spokenAggregation(for: interval).map { "\($0), " } ?? ""
                let issue: (text: String, spoken: String)? = rowIssue.map { lookup in
                    lookup(interval).map { (clock.issueLabel($0), clock.spokenIssueLabel($0)) } ?? ("발표 시각 미상", "발표 시각 미상")
                }
                return WatchRainSlot(
                    id: interval.id,
                    intervalID: interval.id,
                    start: interval.start,
                    end: interval.end,
                    cadence: interval.cadence,
                    timeLabel: clock.label(for: interval),
                    aggregationText: clock.aggregationLabel(for: interval),
                    issueText: issue?.text,
                    valueText: WatchRainFormatter.valueText(interval.probability),
                    kind: kind,
                    isHighlighted: interval.id == highlightedID,
                    isFocused: interval.id == focusedID,
                    voiceOverText: "\(clock.spokenTime(for: interval)), \(spokenAggregation)\(spokenValue)"
                        + (issue.map { ", \($0.spoken)" } ?? "")
                )
            case .gap(let start, let end, let leading, let trailing):
                let label: String
                let spoken: String
                if leading {
                    label = "지금–\(clock.endLabel(end, relativeTo: clock.now))"
                    spoken = "지금부터 \(clock.spokenEnd(end, relativeTo: clock.now))까지"
                } else if trailing {
                    label = "\(clock.pointLabel(start)) 이후"
                    spoken = "\(clock.spokenPoint(start)) 이후"
                } else {
                    label = clock.rangeLabel(start: start, end: end)
                    spoken = clock.spokenRange(start: start, end: end)
                }
                return WatchRainSlot(
                    id: id,
                    intervalID: nil,
                    start: start,
                    end: end,
                    cadence: nil,
                    timeLabel: label,
                    aggregationText: nil,
                    issueText: nil,
                    valueText: "예보 범위 밖",
                    kind: .outOfCoverage,
                    isHighlighted: false,
                    isFocused: id == focusedID,
                    voiceOverText: "\(spoken), 예보 범위 밖"
                )
            }
        }
    }
}

/// Place-local labels: `HH시` points, `HH–HH시` ranges (midnight ending a day reads 24),
/// and 내일/어제/date prefixes relative to the current local date.
struct LocalClock {
    let timeZone: TimeZone
    let now: Date
    private let calendar: Calendar

    init(timeZone: TimeZone, now: Date) {
        self.timeZone = timeZone
        self.now = now
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = timeZone
        self.calendar = calendar
    }

    private func parts(_ date: Date) -> (hour: Int, minute: Int, month: Int, day: Int) {
        let comps = calendar.dateComponents([.month, .day, .hour, .minute], from: date)
        return (comps.hour ?? 0, comps.minute ?? 0, comps.month ?? 0, comps.day ?? 0)
    }

    private func dayOffset(_ date: Date, from reference: Date) -> Int {
        let from = calendar.startOfDay(for: reference)
        let to = calendar.startOfDay(for: date)
        return calendar.dateComponents([.day], from: from, to: to).day ?? 0
    }

    private func prefix(_ date: Date) -> String {
        switch dayOffset(date, from: now) {
        case 0: return ""
        case 1: return "내일 "
        case -1: return "어제 "
        default:
            let p = parts(date)
            return "\(p.month)월 \(p.day)일 "
        }
    }

    /// True when `end` is local midnight ending the day that contains `start`.
    private func endsAtMidnight(_ end: Date, after start: Date) -> Bool {
        let p = parts(end)
        return p.hour == 0 && p.minute == 0 && dayOffset(end, from: start) == 1
    }

    private func clockText(_ date: Date) -> String {
        let p = parts(date)
        return p.minute == 0 ? String(format: "%02d", p.hour) : String(format: "%02d:%02d", p.hour, p.minute)
    }

    private func spokenClock(_ date: Date) -> String {
        let p = parts(date)
        return p.minute == 0 ? "\(p.hour)시" : "\(p.hour)시 \(p.minute)분"
    }

    /// Bounded (KMA) rows read as their range; slot (VC) rows as their own `displayTime`.
    func label(for interval: WatchRainInterval) -> String {
        interval.hasExplicitIntervalBounds
            ? rangeLabel(start: interval.start, end: interval.end)
            : pointLabel(interval.displayTime)
    }

    func spokenTime(for interval: WatchRainInterval) -> String {
        interval.hasExplicitIntervalBounds
            ? spokenRange(start: interval.start, end: interval.end)
            : spokenPoint(interval.displayTime)
    }

    /// A slot (VC) row whose value aggregates hours other than its own: `22–내일 01시 집계`.
    func aggregationLabel(for interval: WatchRainInterval) -> String? {
        guard isAggregated(interval) else { return nil }
        return "\(rangeLabel(start: interval.start, end: interval.end)) 집계"
    }

    func spokenAggregation(for interval: WatchRainInterval) -> String? {
        guard isAggregated(interval) else { return nil }
        return "\(spokenRange(start: interval.start, end: interval.end)) 집계"
    }

    private func isAggregated(_ interval: WatchRainInterval) -> Bool {
        !interval.hasExplicitIntervalBounds
            && (interval.start != interval.displayTime || interval.end != interval.displayTime.addingTimeInterval(3_600))
    }

    func pointLabel(_ date: Date) -> String {
        let text = clockText(date)
        return prefix(date) + (parts(date).minute == 0 ? "\(text)시" : text)
    }

    func spokenPoint(_ date: Date) -> String {
        prefix(date) + spokenClock(date)
    }

    func rangeLabel(start: Date, end: Date) -> String {
        let midnight = endsAtMidnight(end, after: start)
        let hasMinutes = parts(start).minute != 0 || (!midnight && parts(end).minute != 0)
        let endPrefix = (midnight || dayOffset(end, from: start) == 0) ? "" : prefix(end)
        if hasMinutes {
            let endText = midnight ? "24:00" : String(format: "%02d:%02d", parts(end).hour, parts(end).minute)
            return "\(prefix(start))\(String(format: "%02d:%02d", parts(start).hour, parts(start).minute))–\(endPrefix)\(endText)"
        }
        let endHour = midnight ? 24 : parts(end).hour
        return "\(prefix(start))\(String(format: "%02d", parts(start).hour))–\(endPrefix)\(String(format: "%02d", endHour))시"
    }

    func spokenRange(start: Date, end: Date) -> String {
        "\(spokenPoint(start))부터 \(spokenEnd(end, relativeTo: start))까지"
    }

    func endLabel(_ end: Date, relativeTo start: Date) -> String {
        if endsAtMidnight(end, after: start) { return "24시" }
        let endPrefix = dayOffset(end, from: start) == 0 ? "" : prefix(end)
        let text = clockText(end)
        return endPrefix + (parts(end).minute == 0 ? "\(text)시" : text)
    }

    func spokenEnd(_ end: Date, relativeTo start: Date) -> String {
        if endsAtMidnight(end, after: start) { return "24시" }
        let endPrefix = dayOffset(end, from: start) == 0 ? "" : prefix(end)
        return endPrefix + spokenClock(end)
    }

    func issueLabel(_ date: Date) -> String {
        let p = parts(date)
        return p.minute == 0
            ? String(format: "%02d시 발표", p.hour)
            : String(format: "%02d:%02d 발표", p.hour, p.minute)
    }

    func spokenIssueLabel(_ date: Date) -> String {
        "\(spokenClock(date)) 발표"
    }
}
