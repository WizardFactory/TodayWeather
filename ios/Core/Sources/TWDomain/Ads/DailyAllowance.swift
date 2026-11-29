import Foundation

/// The persisted pair of the allowance: a local calendar date (yyyymmdd, ordered as a number) and the count charged on it.
public struct AllowanceDay: Equatable, Codable, Sendable {
    public let date: Int
    public let count: Int64

    public init(date: Int, count: Int64) {
        self.date = date
        self.count = count
    }
}

/// One reservation: its date, and whether its first impression callback or its refund has been handled.
@MainActor
public final class AllowanceCharge {
    public let date: Int
    fileprivate var impressed = false
    fileprivate var refunded = false

    fileprivate init(date: Int) { self.date = date }
}

/// The daily allowance of App Open (#3260, specs/issue-3246.md "Allowance"): the forecast interstitial's cap store
/// (`ForecastAdVisits`: durable charge at reservation, refund on a failure before display, charge of a later display
/// date, earlier dates skipped) generalized from one display to a cap of N charges, as the Android `DailyAllowance`
/// (#3258). It keeps its own record (`AppOpenAllowanceFile`), so it never shares the interstitial's allowance (AL-13);
/// `ForecastAdVisits` and `forecast-ad-day.json` are unchanged.
///
/// `load` reads the record (nil: none, a fresh install; a throw: unreadable); `save` writes it (nil removes it) and
/// answers whether it reached the disk. A reservation whose write fails puts the previous record back, and every write
/// that failed (that restoration, a refund, a later impression date) stays pending: it counts in this process and is
/// written again before any other read of the record (CODEX-3265-5, -16). An unreadable record fails closed for the day
/// it is read on: that day is recorded as spent, so the next local day starts at 0.
///
/// One instance owns the record of an installation (`Monetization`'s App Open owner), so a pending write is never
/// retried over a newer record written by another one (CODEX-3265-15).
@MainActor
public final class DailyAllowance {
    /// A record whose write failed: `day`, or none (nil) for a restored fresh install.
    private struct Unwritten { let day: AllowanceDay? }

    private let load: () throws -> AllowanceDay?
    private let save: (AllowanceDay?) -> Bool
    private var pending: Unwritten?

    public init(load: @escaping () throws -> AllowanceDay?, save: @escaping (AllowanceDay?) -> Bool) {
        self.load = load
        self.save = save
    }

    /// The device's local calendar date as yyyymmdd, read at each evaluation and again at the impression callback.
    public nonisolated static func today() -> Int {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = .autoupdatingCurrent
        let date = calendar.dateComponents([.year, .month, .day], from: Date())
        return (date.year ?? 0) * 10_000 + (date.month ?? 0) * 100 + (date.day ?? 0)
    }

    private enum Record {
        case day(AllowanceDay?)
        case unreadable
    }

    /// The record: the pending write, tried again now, or the stored one.
    private func current() -> Record {
        if let unwritten = pending {
            if save(unwritten.day) { pending = nil }
            return .day(unwritten.day)
        }
        do { return .day(try load()) } catch { return .unreadable }
    }

    /// Writes `day` now, or keeps it pending when the write fails.
    private func write(_ day: AllowanceDay?) {
        pending = save(day) ? nil : Unwritten(day: day)
    }

    /// The count charged on `date`, or nil when `date` is earlier than the stored date or the record is unreadable (the
    /// opportunity is skipped).
    public func charged(_ date: Int) -> Int64? {
        switch current() {
        case .day(let record): return Self.charged(record, date)
        case .unreadable:
            // Fail closed for this day, and give the next one its own count.
            write(AllowanceDay(date: date, count: .max))
            return nil
        }
    }

    private static func charged(_ record: AllowanceDay?, _ date: Int) -> Int64? {
        guard let stored = record else { return 0 }
        if date < stored.date { return nil }
        return date == stored.date ? stored.count : 0
    }

    /// `date` is not earlier than the stored date and its count is below `cap`.
    public func permits(_ date: Int, cap: Int64) -> Bool {
        guard let count = charged(date) else { return false }
        return count < cap
    }

    /// Charges `date` before the SDK's present call (AL-1, AL-8): the count goes up by one and is written durably. Nil
    /// when the allowance does not permit it or the write failed; then nothing may be presented, and the previous
    /// record is put back.
    public func reserve(_ date: Int, cap: Int64) -> AllowanceCharge? {
        let before = current()
        guard case .day(let record) = before else {
            write(AllowanceDay(date: date, count: .max))
            return nil
        }
        guard let count = Self.charged(record, date), count < cap else { return nil }
        guard save(AllowanceDay(date: date, count: count + 1)) else {
            write(record)
            return nil
        }
        pending = nil
        return AllowanceCharge(date: date)
    }

    /// A presentation error before any impression gives the charge back (AL-9); once only, never after an impression.
    public func refund(_ charge: AllowanceCharge) {
        guard !charge.impressed, !charge.refunded else { return }
        charge.refunded = true
        guard case .day(let record) = current(), let stored = record, stored.date == charge.date, stored.count > 0 else { return }
        write(AllowanceDay(date: stored.date, count: stored.count - 1))
    }

    /// The SDK's first impression callback for `charge`, with the date read then (AL-4d, AL-11): a date later than the
    /// stored one is charged too, as (date, 1); an earlier or equal date changes nothing. Later callbacks are ignored.
    public func impression(_ charge: AllowanceCharge, date: Int) {
        guard !charge.impressed else { return }
        charge.impressed = true
        guard case .day(let record) = current() else { return }
        if record == nil || date > record!.date { write(AllowanceDay(date: date, count: 1)) }
    }
}

/// App Open's allowance record (spec "Allowance"): a (date, count) pair in its own file, `app-open-day.json`, beside
/// the forecast interstitial's `forecast-ad-day.json`, so neither consumes the other's allowance (AL-13). Each write is
/// atomic; the folder is excluded from backup, so a backup restore never imports another installation's count.
public struct AppOpenAllowanceFile: Sendable {
    public static let name = "app-open-day.json"
    public let directory: URL

    public init(directory: URL) { self.directory = directory }

    private var file: URL { directory.appendingPathComponent(Self.name) }

    /// The record; nil without a file (a fresh install). Throws when the file exists but cannot be read or decoded.
    public func load() throws -> AllowanceDay? {
        let data: Data
        do { data = try Data(contentsOf: file) } catch let error as CocoaError where error.code == .fileReadNoSuchFile {
            return nil
        }
        return try JSONDecoder().decode(AllowanceDay.self, from: data)
    }

    /// Writes `day` (nil removes the file); true when it reached the disk.
    public func save(_ day: AllowanceDay?) -> Bool {
        do {
            guard let day else {
                do { try FileManager.default.removeItem(at: file) } catch let error as CocoaError where error.code == .fileNoSuchFile {}
                return true
            }
            try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
            var folder = directory
            var values = URLResourceValues()
            values.isExcludedFromBackup = true
            try folder.setResourceValues(values)
            try JSONEncoder().encode(day).write(to: file, options: .atomic)
            return true
        } catch {
            return false
        }
    }

    @MainActor
    public func allowance() -> DailyAllowance {
        DailyAllowance(load: { try load() }, save: { save($0) })
    }
}
