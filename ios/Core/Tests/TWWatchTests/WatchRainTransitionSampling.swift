import Foundation
import Testing
@testable import TWWatch

/// Exhaustive check of derived rain transitions: between consecutive planned entries the output
/// never changes (sampled every minute and one second before each entry), and every entry differs
/// from the one before it.
func expectPlannedRainEntriesMatchFormat(
    _ name: String,
    snapshot: WatchWeatherSnapshot,
    start: Date,
    fromPersistedCache: Bool = false,
    minimumEntries: Int = 2
) {
    let entries = WatchTimelinePlanner.rainEntries(
        selection: .currentLocation,
        snapshot: snapshot,
        now: start,
        fromPersistedCache: fromPersistedCache
    )
    #expect(entries.count >= minimumEntries, "\(name)")
    func signature(_ date: Date) -> WatchRainFormatter.TransitionSignature {
        WatchRainFormatter.TransitionSignature(
            WatchRainFormatter.format(snapshot: snapshot, now: date, fromPersistedCache: fromPersistedCache)
        )
    }
    for (current, next) in zip(entries, entries.dropFirst()) {
        guard let presentation = current.presentation, let nextPresentation = next.presentation else {
            Issue.record("\(name): entry without presentation")
            continue
        }
        let expected = WatchRainFormatter.TransitionSignature(presentation)
        #expect(WatchRainFormatter.TransitionSignature(nextPresentation) != expected, "\(name) no-op entry at \(next.date)")
        var sample = current.date
        var mismatches = 0
        while sample < next.date {
            if signature(sample) != expected { mismatches += 1 }
            sample = sample.addingTimeInterval(60)
        }
        if signature(next.date.addingTimeInterval(-1)) != expected { mismatches += 1 }
        #expect(mismatches == 0, "\(name): output changed between \(current.date) and \(next.date)")
    }
}
