import Foundation
import TWModel

/// In-app destinations. Public deep-link parsing continues to use DeepLinkTarget.
public enum RegionalEntry: Sendable {
    case forecast(region: String, view: WeatherView? = nil, date: String? = nil)
    case air(region: String, metric: String, reading: RegionalReading? = nil)
    case warning(WarningSelection)
}

public struct RegionalReading: Sendable {
    public let region: String
    public let metric: String
    public let value: String
    public let observedAt: String?
    public let scope: String?
    public let city: String

    public var unit: String { AirQuality.codeUnit(metric) }
}

public struct WarningSelection: Sendable {
    public enum Status: Sendable { case unverified, ended, unavailable }
    public let card: WarningCard
    public let section: WarningSituation
    public let area: String?
    public let status: Status
    public let issuedAt: String?

    public init(card: WarningCard, section: WarningSituation, area: String?, status: Status = .unverified, issuedAt: String? = nil) {
        self.card = card
        self.section = section
        self.area = area
        self.status = status
        self.issuedAt = issuedAt
    }
}

public enum RegionalNavigation {
    // Fixed representative points from server/lib/air/nationAir.js.
    private static let air: [String: (String, String?, Double, Double)] = [
        "서울": ("서울", "seoul", 37.5665, 126.9780), "부산": ("부산", "busan", 35.1796, 129.0756),
        "대구": ("대구", "daegu", 35.8714, 128.6014), "인천": ("인천", "incheon", 37.4563, 126.7052),
        "광주": ("광주", "gwangju", 35.1595, 126.8526), "대전": ("대전", "daejeon", 36.3504, 127.3845),
        "울산": ("울산", "ulsan", 35.5384, 129.3114), "경기": ("수원", "suwon", 37.2636, 127.0286),
        "강원": ("춘천", "chuncheon", 37.8813, 127.7298), "충북": ("청주", "cheongju", 36.6424, 127.4890),
        "충남": ("홍성", nil, 36.6012, 126.6608), "전북": ("전주", "jeonju", 35.8242, 127.1480),
        "전남": ("목포", "mokpo", 34.8118, 126.3922), "경북": ("안동", "andong", 36.5684, 128.7294),
        "경남": ("창원", nil, 35.2280, 128.6811), "제주": ("제주", "jeju", 33.4996, 126.5312),
        "세종": ("세종", nil, 36.4800, 127.2890),
    ]

    public static func metric(_ code: String) -> String? {
        let normalized = code == "pm2.5" ? "pm25" : code
        return Nationwide.airTypes.contains(normalized == "pm25" ? "pm2.5" : normalized) ? normalized : nil
    }

    public static func weatherTarget(region: String, view: WeatherView) -> DeepLinkTarget? {
        guard Nationwide.weatherCities.contains(where: { $0.name == region }),
              let place = DeepLinkCatalog.places.first(where: { $0.name == region }) else { return nil }
        return .place(slug: place.id, view: view, pollutant: nil)
    }

    public static func airTarget(region: String, code: String) -> DeepLinkTarget? {
        guard let target = air[region], let metric = metric(code) else { return nil }
        if let slug = target.1 { return .place(slug: slug, view: .air, pollutant: metric) }
        return .coordinate(lat: target.2, lon: target.3, name: target.0, view: .air, pollutant: metric)
    }

    public static func isValid(_ entry: RegionalEntry) -> Bool {
        switch entry {
        case .forecast(let region, let view, _): weatherTarget(region: region, view: view ?? .hourly) != nil
        case .air(let region, let metric, _): airTarget(region: region, code: metric) != nil
        case .warning: true
        }
    }

    public static func reading(region: String, code: String, nation: NationResponse?) -> RegionalReading? {
        guard let target = air[region], let metric = metric(code) else { return nil }
        let row = nation?.air.first { $0.raw("sidoName")?.stringValue == region }
        let value = row?.value(metric)
        return RegionalReading(region: region, metric: metric, value: Js.present(value) ? Js.display(value) : "—",
                               observedAt: row?.raw("dataTime")?.stringValue,
                               scope: row?.raw("coverage")?.stringValue, city: target.0)
    }

    private static let warningSuffixes = ["", "시", "도", "광역시", "특별시", "특별자치시", "특별자치도"]

    /// A subordinate occurrence makes the hint ambiguous, even with one top-level match.
    public static func warningForSummary(_ hint: String, cards: [WarningCard]) -> WarningSelection? {
        let names = Set(warningSuffixes.map { hint + $0 })
        var found: WarningSelection?
        for card in cards {
            for section in card.situations {
                for (area, line) in zip(section.locations, section.lines) {
                    let weight = warningAreaWeight(hint, names: names, area: area)
                    if weight == 0 { continue }
                    guard weight == 1, found == nil else { return nil }
                    found = WarningSelection(card: card, section: section, area: line)
                }
            }
        }
        return found
    }

    private static func warningAreaWeight(_ hint: String, names: Set<String>, area: String) -> Int {
        var depth = 0
        var first = true
        var weight = 0
        let tokens = area.matches(of: /[(),]|[^(),\s]+/)
        for match in tokens {
            switch match.output {
            case "(": depth += 1
            case ")": depth -= 1; first = false
            case ",": first = depth == 0
            default:
                if names.contains(String(match.output)) {
                    let ambiguousCity = hint == "광주" && match.output == "광주시"
                    weight += depth == 0 && first && !ambiguousCity ? 1 : 2
                }
                first = false
            }
        }
        return weight > 0 && depth != 0 ? 2 : weight
    }

    public static func tomorrow(at now: Date) -> String {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: "Asia/Seoul")!
        let day = calendar.dateComponents([.year, .month, .day], from: now.addingTimeInterval(86_400))
        return String(format: "%04d%02d%02d", day.year!, day.month!, day.day!)
    }

    public static func forecastDate(_ value: JSONObject) -> String? {
        let date = value["date"]?.stringValue ?? value["date"]?.numberValue?.text
        guard let date, date.count == 8 else { return nil }
        guard Js.number(value["time"]) == 24 else { return date }
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: "Asia/Seoul")!
        let components = DateComponents(year: Int(date.prefix(4)), month: Int(date.dropFirst(4).prefix(2)), day: Int(date.suffix(2)))
        return calendar.date(from: components).map(tomorrow(at:))
    }
}
