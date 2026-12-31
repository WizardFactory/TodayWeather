import Foundation
import TWModel

public enum RankedForecastKind: String, Sendable {
    case air, warning, weather, thermal, uv, term, range, comparison
}

public struct RankedForecastRow: Sendable, Equatable {
    public let text: String
    public let kind: RankedForecastKind
    public let id: String

    public var action: PageAction? {
        switch kind {
        case .air: .airInfo("aqi")
        case .warning: .warnings
        default: nil
        }
    }
}

/// The server's ordered forecast rows from a request-matched cityRecord.
public struct RankedForecast: Sendable, Equatable {
    public static let keys = ["summary1st", "summary1stMeta", "summary2nd", "summary2ndMeta"]

    public let rows: [RankedForecastRow]
    /// The next presentation boundary, including the start of a future-dated first row.
    public let changesAt: Date?

    private struct Candidate {
        let row: RankedForecastRow
        let start: Double
        let end: Double
    }

    public static func select(_ city: JSONObject?, now: Date) -> Self {
        guard city?["country"]?.stringValue == "KR", city?["source"]?.stringValue == "KMA",
              let current = city?["currentWeather"]?.objectValue,
              let first = candidate("summary1st", current) else {
            return Self(rows: [], changesAt: nil)
        }
        let time = now.timeIntervalSince1970
        if time < first.start {
            let next = first.start - time <= 600 ? Date(timeIntervalSince1970: first.start) : nil
            return Self(rows: [], changesAt: next)
        }
        // Server1 computes KST dates at UTC+09:00 and also caps freshness at local midnight.
        let midnight = first.start + 86_400 - (first.start + 32_400).truncatingRemainder(dividingBy: 86_400)
        let expiry = min(first.end, midnight)
        guard time < expiry else { return Self(rows: [], changesAt: nil) }

        var rows = [first.row]
        if let second = candidate("summary2nd", current),
           second.start == first.start, second.end == first.end,
           !JSString.equal(second.row.id, first.row.id),
           !JSString.equal(second.row.text, first.row.text) {
            rows.append(second.row)
        }
        return Self(rows: rows, changesAt: Date(timeIntervalSince1970: expiry))
    }

    private static func candidate(_ key: String, _ current: JSONObject) -> Candidate? {
        guard let text = nonblank(current[key]), let meta = current[key + "Meta"]?.objectValue,
              let kind = meta["kind"]?.stringValue.flatMap(RankedForecastKind.init(rawValue:)),
              let id = nonblank(meta["id"]),
              let start = epoch(meta["validFrom"]), let end = epoch(meta["expiresAt"]),
              end > start, end - start <= 600 else { return nil }
        return Candidate(row: RankedForecastRow(text: text, kind: kind, id: id), start: start, end: end)
    }

    private static func nonblank(_ value: JSONValue?) -> String? {
        guard let text = value?.stringValue, !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return nil }
        return text
    }

    private static func epoch(_ value: JSONValue?) -> Double? {
        guard let time = value?.numberValue?.double,
              (0...9_007_199_254_740_991).contains(time), time.rounded(.towardZero) == time else { return nil }
        return time
    }
}
