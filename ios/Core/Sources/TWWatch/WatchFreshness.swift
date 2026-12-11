import Foundation

/// Freshness thresholds for Watch current readings (specs/issue-3325.md rule 3):
/// - `observedAt == nil` -> `.unknownTime` (suppresses live-looking face value, shows 시각 미상 in W1 details)
/// - `-300s <= age <= 3600s` -> `.normal` (up to 1 hour, allowing 5 min clock-skew tolerance)
/// - `3600s < age <= 10800s` -> `.dated` (over 1 hour through 3 hours)
/// - `age > 10800s` or `age < -300s` (beyond clock-skew tolerance) -> `.expired` (갱신 필요)
public enum WatchFreshness: String, Codable, Hashable, Sendable {
    case normal
    case dated
    case expired
    case unknownTime

    public static let normalMaxAge: TimeInterval = 3_600
    public static let datedMaxAge: TimeInterval = 10_800
    public static let futureTolerance: TimeInterval = 300

    public static func evaluate(observedAt: Date?, now: Date) -> WatchFreshness {
        guard let observedAt else { return .unknownTime }
        let age = now.timeIntervalSince(observedAt)
        if age < -futureTolerance { return .expired }
        if age <= normalMaxAge { return .normal }
        if age <= datedMaxAge { return .dated }
        return .expired
    }

    /// Freshness of a cached current reading whose observation time may be unknown (overseas VC).
    ///
    /// A reading cannot be observed after it was fetched, so `fetchedAt` bounds an unknown observation
    /// time: once the fetch itself is more than `datedMaxAge` old the reading is `.expired` (suppressed
    /// offline) even though its own observation time stays unknown. Known times follow `evaluate`.
    public static func evaluate(observedAt: Date?, fetchedAt: Date, now: Date) -> WatchFreshness {
        guard observedAt == nil else { return evaluate(observedAt: observedAt, now: now) }
        return now.timeIntervalSince(fetchedAt) > datedMaxAge ? .expired : .unknownTime
    }

    /// The next degradation instant matching `evaluate(observedAt:fetchedAt:now:)`.
    public static func nextTransition(observedAt: Date?, fetchedAt: Date, now: Date) -> Date? {
        guard observedAt == nil else { return nextTransition(observedAt: observedAt, now: now) }
        let boundary = fetchedAt.addingTimeInterval(datedMaxAge + 1)
        return boundary > now ? boundary : nil
    }

    /// The next instant where freshness transitions to a more degraded tier, for WidgetKit timeline scheduling.
    public static func nextTransition(observedAt: Date?, now: Date) -> Date? {
        guard let observedAt else { return nil }
        let age = now.timeIntervalSince(observedAt)
        if age < -futureTolerance { return nil }
        if age <= normalMaxAge {
            return observedAt.addingTimeInterval(normalMaxAge + 1)
        }
        if age <= datedMaxAge {
            return observedAt.addingTimeInterval(datedMaxAge + 1)
        }
        return nil
    }
}
