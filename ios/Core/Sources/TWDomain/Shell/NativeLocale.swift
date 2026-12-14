import Foundation

/// Device preferences used by TodayWeather and the WidgetKit extension. The viewed place's
/// time zone is supplied separately when a timestamp is displayed.
public struct NativeLocale: Hashable, Sendable {
    public static let catalogs = ["en", "es", "ja", "de", "pt", "fr", "ko"]

    public let language: String
    public let region: String?
    public let usesInternationalFormats: Bool

    public init(preferredLanguages: [String], region: String? = nil) {
        let primary = preferredLanguages.first?.split(whereSeparator: { $0 == "-" || $0 == "_" })
            .first?.lowercased()
        let supported = primary.flatMap { Self.catalogs.contains($0) ? $0 : nil }
        language = supported ?? "en"
        if let region {
            let code = region.uppercased()
            self.region = RegionalPolicy.managedRegions.contains(code) ? code : nil
        } else {
            self.region = AppLanguage.detectRegion(preferredLanguages)
        }
        usesInternationalFormats = supported == nil || self.region == nil
    }

    public static var system: Self {
        Self(preferredLanguages: Locale.preferredLanguages, region: Locale.autoupdatingCurrent.region?.identifier)
    }

    public var acceptLanguage: String {
        region.map { "\(language)-\($0)" } ?? language
    }

    public var formatLocale: Locale {
        Locale(identifier: usesInternationalFormats ? "en_US_POSIX" : acceptLanguage)
    }

    public func number(_ value: Double, minimumFractionDigits: Int = 0, maximumFractionDigits: Int = 0) -> String {
        let least = Swift.min(minimumFractionDigits, maximumFractionDigits)
        return value.formatted(.number.locale(formatLocale).precision(.fractionLength(least...maximumFractionDigits)))
    }

    /// Legacy hourly and daily rows contain civil dates and hours for the viewed place.
    /// Represent those wall-clock values in GMT so a device-zone offset cannot shift their labels.
    public static func wallClock(date: String, hour: Int = 0, minute: Int = 0) -> Date? {
        let compact = String(date.prefix(10)).replacingOccurrences(of: ".", with: "")
            .replacingOccurrences(of: "-", with: "")
        guard compact.count == 8,
              let year = Int(compact.prefix(4)), let month = Int(compact.dropFirst(4).prefix(2)),
              let day = Int(compact.suffix(2)), (0...24).contains(hour), (0...59).contains(minute),
              hour != 24 || minute == 0 else { return nil }
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = .gmt
        let dateParts = DateComponents(year: year, month: month, day: day)
        guard dateParts.isValidDate(in: calendar), let midnight = calendar.date(from: dateParts) else { return nil }
        return calendar.date(byAdding: .minute, value: hour * 60 + minute, to: midnight)
    }

    public static func wallClock(dateTime: String) -> Date? {
        let parts = dateTime.split(whereSeparator: { $0 == " " || $0 == "T" })
        guard parts.count == 2 else { return nil }
        let clock = parts[1].split(separator: ":")
        guard clock.count >= 2, let hour = Int(clock[0]), let minute = Int(clock[1]) else { return nil }
        return wallClock(date: String(parts[0]), hour: hour, minute: minute)
    }

    public enum TimestampStyle: Sendable { case shortDate, date, time, hour, dateTime }

    public func timestamp(_ value: Date, zone: TimeZone, style: TimestampStyle) -> String {
        let formatter = DateFormatter()
        formatter.locale = formatLocale
        formatter.calendar = Calendar(identifier: .gregorian)
        formatter.timeZone = zone
        if usesInternationalFormats {
            let pattern: String
            switch style {
            case .shortDate: pattern = "MM-dd"
            case .date: pattern = "yyyy-MM-dd"
            case .time: pattern = "HH:mm"
            case .hour: pattern = "HH"
            case .dateTime: pattern = "yyyy-MM-dd HH:mm"
            }
            formatter.dateFormat = pattern
        } else {
            let template: String
            switch style {
            case .shortDate: template = "Md"
            case .date: template = "yMd"
            case .time: template = "jm"
            case .hour: template = "j"
            case .dateTime: template = "yMdjm"
            }
            formatter.setLocalizedDateFormatFromTemplate(template)
        }
        return formatter.string(from: value)
    }
}
