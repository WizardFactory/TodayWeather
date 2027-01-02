import Foundation

public enum AssistantTime: Sendable {
    public enum Fold: String, Sendable { case earlier, later }
    case now
    case instant(Date)
    case interval(Date, Date)
    case civil(day: String, clock: String? = nil, endDay: String? = nil, endClock: String? = nil,
               zone: String? = nil, fold: Fold? = nil)
}

public struct AssistantTimeError: Error, Sendable {
    public let reason: AssistantReason
    public let options: [String]

    init(_ reason: AssistantReason, options: [String] = []) {
        self.reason = reason
        self.options = options
    }
}

public struct AssistantWindow: Equatable, Sendable {
    public let from: Date
    public let until: Date
    public let zone: String
    public let localDate: String
    public let endLocalDate: String
    public let isNow: Bool

    public static func resolve(_ time: AssistantTime, at now: Date, zone: String,
                               weekendZones: Set<String> = [
                                   "Asia/Seoul", "Asia/Tokyo", "Asia/Singapore", "Asia/Hong_Kong", "Asia/Shanghai",
                                   "America/New_York", "America/Los_Angeles", "Europe/London", "Europe/Paris", "Europe/Berlin"
                               ]) throws -> Self {
        guard let local = calendar(zone) else { throw AssistantTimeError(.unknownZone) }

        func window(_ from: Date, _ until: Date, isNow: Bool = false) throws -> Self {
            guard from < until else { throw AssistantTimeError(.timeChoices) }
            return Self(from: from, until: until, zone: zone, localDate: dayString(from, local),
                        endLocalDate: dayString(until.addingTimeInterval(-0.000001), local), isNow: isNow)
        }

        switch time {
        case .now: return try window(now, now.addingTimeInterval(0.001), isNow: true)
        case .instant(let start): return try window(start, start.addingTimeInterval(0.001))
        case .interval(let start, let end): return try window(start, end)
        case .civil(let day, let clock, let endDay, let endClock, let zoneOverride, let fold):
            let rulingZone = zoneOverride ?? zone
            guard let civil = calendar(rulingZone) else { throw AssistantTimeError(.unknownZone) }
            guard endClock == nil || endDay != nil, fold == nil || clock != nil, endDay != "weekend",
                  day != "weekend" || clock == nil && endDay == nil else {
                throw AssistantTimeError(.timeChoices)
            }
            if [day, endDay].contains("weekend"), !weekendZones.contains(rulingZone) {
                throw AssistantTimeError(.weekendConvention)
            }
            let startDay = try civilDate(day, relativeTo: now, in: civil)
            let from = try wallTime(day: startDay, clock: clock ?? "00:00", in: civil, fold: fold)
            if clock != nil && endDay == nil && day != "weekend" {
                return try window(from, from.addingTimeInterval(3600))
            }
            let finalDay = try endDay.map { try civilDate($0, relativeTo: now, in: civil) }
                ?? utc.date(byAdding: .day, value: day == "weekend" ? 2 : 1, to: startDay)!
            let until = try wallTime(day: finalDay, clock: endClock ?? "00:00", in: civil, fold: nil)
            return try window(from, until)
        }
    }

    static func calendar(_ zone: String) -> Calendar? {
        guard (zone == "UTC" || (zone.contains("/") && !zone.hasPrefix("Etc/GMT"))),
              let timeZone = TimeZone(identifier: zone) else { return nil }
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = timeZone
        return calendar
    }

    private static let utc = calendar("UTC")!

    static func dayString(_ date: Date, _ calendar: Calendar) -> String {
        let parts = calendar.dateComponents([.year, .month, .day], from: date)
        return String(format: "%04d-%02d-%02d", parts.year!, parts.month!, parts.day!)
    }

    private static func civilDate(_ day: String, relativeTo now: Date, in calendar: Calendar) throws -> Date {
        var parts = calendar.dateComponents([.year, .month, .day], from: now)
        switch day {
        case "today", "tomorrow", "weekend":
            let weekday = calendar.component(.weekday, from: now)
            let shift = day == "today" ? 0 : day == "tomorrow" ? 1 : weekday == 1 ? -1 : 7 - weekday
            return utc.date(byAdding: .day, value: shift, to: utc.date(from: parts)!)!
        default:
            guard day.range(of: #"^\d{4}-\d{2}-\d{2}$"#, options: .regularExpression) != nil else {
                throw AssistantTimeError(.timeChoices)
            }
            let values = day.split(separator: "-").compactMap { Int($0) }
            guard values.count == 3 else { throw AssistantTimeError(.timeChoices) }
            parts.year = values[0]
            parts.month = values[1]
            parts.day = values[2]
            guard let date = utc.date(from: parts), dayString(date, utc) == day else {
                throw AssistantTimeError(.timeChoices)
            }
            return date
        }
    }

    private static func wallTime(day: Date, clock: String, in calendar: Calendar,
                                 fold: AssistantTime.Fold?) throws -> Date {
        guard clock.range(of: #"^(?:[01][0-9]|2[0-3]):[0-5][0-9]$"#, options: .regularExpression) != nil else {
            throw AssistantTimeError(.timeChoices)
        }
        var parts = utc.dateComponents([.year, .month, .day], from: day)
        parts.hour = Int(clock.prefix(2))
        parts.minute = Int(clock.suffix(2))
        parts.second = 0
        let wall = utc.date(from: parts)!
        // Enumerate the offsets in force on either side of the wall clock and round-trip.
        // This also handles a skipped date and non-hour offset changes.
        let zone = calendar.timeZone
        let offsets = Set([-172800.0, 0, 172800].map { zone.secondsFromGMT(for: wall.addingTimeInterval($0)) })
        let matches = offsets.map { wall.addingTimeInterval(-Double($0)) }.filter {
            calendar.dateComponents([.year, .month, .day, .hour, .minute, .second], from: $0) == parts
        }.sorted()
        guard let first = matches.first else { throw AssistantTimeError(.timeGap) }
        if matches.count == 1 {
            guard fold == nil else { throw AssistantTimeError(.timeChoices) }
            return first
        }
        if let fold { return fold == .earlier ? first : matches[matches.count - 1] }
        let formatter = ISO8601DateFormatter()
        formatter.timeZone = zone
        throw AssistantTimeError(.timeFold, options: matches.map { formatter.string(from: $0) })
    }

    static func localStamp(_ value: String?, zone: String) -> Date? {
        guard let value, let calendar = calendar(zone) else { return nil }
        let normalized = value.replacingOccurrences(of: ".", with: "-")
        if normalized.count == 12 && normalized.allSatisfy(\.isASCII) {
            let digits = Array(normalized)
            let day = String(digits[0..<4]) + "-" + String(digits[4..<6]) + "-" + String(digits[6..<8])
            let clock = String(digits[8..<10]) + ":" + String(digits[10..<12])
            return localStamp(day + " " + clock, zone: zone)
        }
        guard normalized.count == 16,
              let day = try? civilDate(String(normalized.prefix(10)), relativeTo: .distantPast, in: calendar),
              normalized.dropFirst(10).first == " " else { return nil }
        let clock = String(normalized.suffix(5))
        if clock == "24:00" {
            guard let next = utc.date(byAdding: .day, value: 1, to: day),
                  let local = calendar.date(from: utc.dateComponents([.year, .month, .day], from: next))
            else { return nil }
            return calendar.startOfDay(for: local)
        }
        return try? wallTime(day: day, clock: clock, in: calendar, fold: nil)
    }
}
