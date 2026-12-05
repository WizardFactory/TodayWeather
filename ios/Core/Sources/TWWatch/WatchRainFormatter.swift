import Foundation

public enum WatchRainStatus: String, Equatable, Sendable {
    /// At least one forecast interval overlaps the six-hour window.
    case normal
    /// No usable rain rows: shown as 자료 없음, never as dry.
    case empty
    /// Rows exist, but none overlaps the six-hour window yet.
    case outOfCoverage
    /// Every row has ended or the forecast cycle can no longer be reused: 갱신 필요.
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
    /// Attributable issue time for F2 (`nil` when the cycle is unattributed, e.g. VC).
    public let issueTimeText: String?
    /// W2 issue line: the attributable time or 발표 시각 미상.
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
    /// Attributed KMA cycles are reused for twelve hours after their oldest issue time.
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

        let attributedIssue: Date? = rain.flatMap { $0.hasAttributedForecastCycle ? $0.issuedAt : nil }
        let highlighted = evaluation.status == .normal ? highlight(evaluation.windowIntervals) : nil
        let issueDate = highlighted?.issuedAt ?? attributedIssue
        let issueText = issueDate.map { clock.issueLabel($0) }
        let spokenIssue = issueDate.map { clock.spokenIssueLabel($0) } ?? "발표 시각 미상"
        let detailIssueText = issueText ?? "발표 시각 미상"
        let route = WatchRoute.rain(placeID: snapshot.placeID, intervalID: highlighted?.id)

        guard evaluation.status == .normal, let highlighted else {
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
                route: route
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
            cursor = max(cursor, interval.end)
        }
        if windowEnd.timeIntervalSince(cursor) >= minimumGapDuration {
            drafts.append(.gap(start: cursor, end: windowEnd, leading: cursor == now, trailing: true))
        }

        let slotIDs = drafts.map(\.id)
        let focusedSlotID = focusedIntervalID.flatMap { slotIDs.contains($0) ? $0 : nil } ?? highlighted.id
        let slots = drafts.map { draft in
            draft.slot(clock: clock, highlightedID: highlighted.id, focusedID: focusedSlotID)
        }

        let highlightedLabel = clock.label(for: highlighted)
        let highlightedValue = valueText(highlighted.probability)
        let spokenHighlight = "\(clock.spokenTime(for: highlighted)) \(spokenProbability(highlighted.probability))"
        let detailParts = [placeName, "시간별 강수", spokenIssue] + slots.map(\.voiceOverText)

        return WatchRainPresentation(
            status: .normal,
            placeName: placeName,
            slots: slots,
            highlightedIntervalID: highlighted.id,
            focusedSlotID: focusedSlotID,
            rectangularPrimary: "\(highlightedLabel) · 강수 \(highlightedValue)",
            rectangularSecondary: issueText.map { "\(placeName) · \($0)" } ?? placeName,
            issueTimeText: issueText,
            detailIssueTimeText: detailIssueText,
            windowText: "다음 6시간",
            voiceOverText: "\(placeName), 강수 확률, \(spokenHighlight), \(spokenIssue).",
            detailVoiceOverText: detailParts.joined(separator: ", ") + ".",
            route: route
        )
    }

    /// The earliest upcoming instant at which F2/W2 output changes, or `nil` once the forecast is
    /// empty or expired. Every candidate is the first instant at which `format` already differs:
    /// - a row entering the window (`coverageStart - window + 1`; the window test is `coverageStart < now + window`),
    /// - a leading gap vanishing (`coverageStart - minimumGap + 1` of the first upcoming row),
    /// - a trailing gap appearing (`end + minimumGap - window`), a row ending (`end`),
    /// - cycle expiry (`format` is `.expired` from `cycleExpiry`) and the local midnight that changes 내일 labels.
    public static func nextTransition(
        snapshot: WatchWeatherSnapshot,
        now: Date,
        fromPersistedCache: Bool = false
    ) -> Date? {
        guard let rain = snapshot.rain else { return nil }
        let status = evaluate(snapshot: snapshot, now: now, fromPersistedCache: fromPersistedCache).status
        guard status == .normal || status == .outOfCoverage else { return nil }

        var candidates: [Date] = [cycleExpiry(snapshot: snapshot, rain: rain)]
        let upcoming = WatchSnapshotProjector.sortedForWindow(rain.intervals.filter { $0.end > now })
        if let first = upcoming.first {
            candidates.append(first.coverageStart.addingTimeInterval(1 - minimumGapDuration))
        }
        for interval in upcoming {
            candidates.append(interval.coverageStart.addingTimeInterval(1 - windowDuration))
            candidates.append(interval.end)
            candidates.append(interval.end.addingTimeInterval(minimumGapDuration - windowDuration))
        }
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = snapshot.placeTimeZone
        if let midnight = calendar.dateInterval(of: .day, for: now)?.end {
            candidates.append(midnight)
        }
        return candidates.filter { $0 > now }.min()
    }

    // MARK: - Evaluation

    private struct Evaluation {
        let status: WatchRainStatus
        let windowIntervals: [WatchRainInterval]
    }

    private static func evaluate(snapshot: WatchWeatherSnapshot, now: Date, fromPersistedCache: Bool) -> Evaluation {
        guard let rain = snapshot.rain, !rain.intervals.isEmpty else {
            return Evaluation(status: .empty, windowIntervals: [])
        }
        // No persistent unattributed fallback: a stored VC cycle cannot prove its age is reusable.
        if fromPersistedCache && !rain.hasAttributedForecastCycle {
            return Evaluation(status: .expired, windowIntervals: [])
        }
        if now >= cycleExpiry(snapshot: snapshot, rain: rain) {
            return Evaluation(status: .expired, windowIntervals: [])
        }
        let windowEnd = now.addingTimeInterval(windowDuration)
        let inWindow = WatchSnapshotProjector.sortedForWindow(
            rain.intervals.filter { $0.end > now && $0.coverageStart < windowEnd }
        )
        if !inWindow.isEmpty {
            return Evaluation(status: .normal, windowIntervals: inWindow)
        }
        let hasFuture = rain.intervals.contains { $0.end > now && $0.coverageStart >= windowEnd }
        return Evaluation(status: hasFuture ? .outOfCoverage : .expired, windowIntervals: [])
    }

    /// First instant at which the cycle can no longer be reused (one second past its maximum age).
    private static func cycleExpiry(snapshot: WatchWeatherSnapshot, rain: WatchRainForecast) -> Date {
        if rain.hasAttributedForecastCycle, let issuedAt = rain.issuedAt {
            return issuedAt.addingTimeInterval(attributedCycleMaxAge + 1)
        }
        return snapshot.fetchedAt.addingTimeInterval(unattributedCycleMaxAge + 1)
    }

    /// Highest known probability above zero (earliest on tie), else the earliest explicit 0%,
    /// else the earliest unavailable interval.
    private static func highlight(_ intervals: [WatchRainInterval]) -> WatchRainInterval? {
        var best: WatchRainInterval?
        for interval in intervals {
            guard let value = interval.probability.knownValue, value > 0 else { continue }
            if let current = best?.probability.knownValue, current >= value { continue }
            best = interval
        }
        return best
            ?? intervals.first { $0.probability == .known(0) }
            ?? intervals.first { $0.probability == .unavailable }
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

        var id: String {
            switch self {
            case .interval(let interval): interval.id
            case .gap(let start, _, _, _): "gap-\(Int64(start.timeIntervalSince1970.rounded(.down)))"
            }
        }

        func slot(clock: LocalClock, highlightedID: String, focusedID: String) -> WatchRainSlot {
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
                return WatchRainSlot(
                    id: interval.id,
                    intervalID: interval.id,
                    start: interval.start,
                    end: interval.end,
                    cadence: interval.cadence,
                    timeLabel: clock.label(for: interval),
                    valueText: WatchRainFormatter.valueText(interval.probability),
                    kind: kind,
                    isHighlighted: interval.id == highlightedID,
                    isFocused: interval.id == focusedID,
                    voiceOverText: "\(clock.spokenTime(for: interval)), \(spokenValue)"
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
