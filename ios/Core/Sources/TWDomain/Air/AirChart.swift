import Foundation
import TWModel

/// The SVG ngAirChart (client/www/js/app.js L1552-L1704) draws for S05's hourly series in a `width` × `height` pt area:
/// an x axis `bottom` pt from the top with a tick at the middle of each date's band (`ticks`) and its line from
/// `domainStart` to `domainEnd`, then a bar per slot (`bars`), which covers the axis where it stands. A series with a slot
/// the apply did not reach draws nothing (the directive stops at it): `domainStart` is nil and there are no ticks or bars.
/// Port of the Android `AirChart` (AN-09).
public struct AirChart: Sendable, Equatable {
    /// A tick at `x`: a 6 pt line down from the axis, which for the 13th date (the current hour) reaches up to the top of
    /// the chart 2 pt wide (`current`); its `label` (the hour every three hours, else empty) 9 pt under the axis with
    /// `dy` 0.71 em, and under 0시 the `date` (`MM.DD`) 1.065 em lower.
    public struct Tick: Sendable, Equatable {
        public let x: Double
        public let label: String
        public let date: String?
        public let current: Bool
    }

    /// A bar of a slot: `fill` its grade color (nil: the class color); `current` the current hour (`chart-bar`).
    public struct Bar: Sendable, Equatable {
        public let x: Double
        public let y: Double
        public let width: Double
        public let height: Double
        public let fill: String?
        public let current: Bool
    }

    public let width: Double
    public let height: Double
    public let bottom: Double
    public let ticks: [Tick]
    public let domainStart: Double?
    public let domainEnd: Double?
    public let bars: [Bar]

    /// Margins of the directive: top -5, right 5, bottom 35, left 5.
    static let side = 5.0
    static let marginBottom = 35.0
    static let marginTop = -5.0

    /// The narrowest blank between two axis labels in points, as between the Hourly chart's hour labels.
    public static let minimumLabelGap = 4.0

    /// The chart of `series` with the colors of `standard`; `hour` is `LOC_HOUR` (`strHour`). With `labelWidth` (the
    /// drawn width of a 13 pt label), the labels fit the chart: see `fitLabels`.
    public static func build(_ series: AirSeries, standard: AirStandard?, hour: String, width: Double, height: Double = 100,
                             localization: NativeLocale? = nil, labelWidth: ((String) -> Double)? = nil) -> AirChart {
        let bottom = height - marginBottom
        let slots = series.data
        if slots.contains(where: { $0 == nil || $0 == .null }) {
            return AirChart(width: width, height: height, bottom: bottom, ticks: [], domainStart: nil, domainEnd: nil, bars: [])
        }
        // d3.max(data, d => d.val + d.val/10): an undefined value is NaN and skipped, null counts as 0. A truthy standard
        // maximum raises it (Math.max: NaN when no slot has a value).
        var top: Double? = D3.max(slots.map { slot -> Double? in
            let v = value(slot)
            return v + v / 10
        })
        if let std = series.maxValue, std != 0, !std.isNaN {
            if let m = top { top = m.isNaN ? .nan : Swift.max(std, m) } else { top = .nan }
        }
        let y = D3.Linear(0, top, bottom, marginTop)
        let dates = slots.map { Js.string($0?.objectValue?["date"]) }
        // An ordinal domain keeps each date once, in order; the bands share the width between them.
        var domain: [String] = []
        for d in dates where !domain.contains(where: { JSString.equal($0, d) }) { domain.append(d) }
        let band = D3.band(side, width - side, domain.count)
        let hours = domain.map { parseInt(substring($0, 11, 13)) }
        let cordovaTicks = domain.enumerated().map { i, date -> Tick in
            let hourOfDay = parseInt(substring(date, 11, 13))
            let shown = hourOfDay == 0 || (!hourOfDay.isNaN && hourOfDay.truncatingRemainder(dividingBy: 3) == 0)
            let at = localization == nil ? nil : NativeLocale.wallClock(dateTime: date)
            let clock = Js.numberToString(hourOfDay) + hour
            let day = substring(date, 5, 7) + "." + substring(date, 8, 10)
            let displayClock = at.flatMap { localization?.timestamp($0, zone: .gmt, style: .hour) } ?? clock
            let displayDay = at.flatMap { localization?.timestamp($0, zone: .gmt, style: .shortDate) } ?? day
            return Tick(x: side + band * Double(i) + band / 2,
                        label: shown ? displayClock : "",
                        date: hourOfDay == 0 ? displayDay : nil,
                        current: i == 12)
        }
        let ticks = labelWidth.map { fitLabels(cordovaTicks, hours: hours, width: width, labelWidth: $0) } ?? cordovaTicks
        let bars = slots.enumerated().map { i, slot -> Bar in
            let row = slot?.objectValue
            let v = row?["val"]
            let present = Js.present(v)
            let color = AirQuality.gradeColor(standard, row?["grade"], nil)
            return Bar(x: band * Double(i) + 1 + side,
                       y: present ? y(Js.number(v)) : y(0),
                       width: band - 2,
                       height: present ? y(0) - y(Js.number(v)) : 0,
                       fill: color.isEmpty ? nil : color,
                       current: i == 12)
        }
        return AirChart(width: width, height: height, bottom: bottom, ticks: ticks, domainStart: side, domainEnd: width - side,
                        bars: bars)
    }

    /// The labels the chart can draw whole and apart (IOS-HOURLY-KO-02): the Cordova chart labels every third hour,
    /// whatever its width. A label is centered on its tick; one whose extent would leave the chart (`0...width`) is not
    /// drawn, and the step grows from 3 to 6, 12 and 24 hours (midnight, which carries the date, always stays a step)
    /// until every two neighbouring labels are at least `minimumLabelGap` apart. Dates follow the edge rule alone: they
    /// are a day apart. The ticks themselves stay.
    static func fitLabels(_ ticks: [Tick], hours: [Double], width: Double, labelWidth: (String) -> Double) -> [Tick] {
        func inside(_ text: String, _ x: Double) -> Bool {
            let half = labelWidth(text) / 2
            return x - half >= 0 && x + half <= width
        }
        var kept: [Int] = []
        for step in [3.0, 6, 12, 24] {
            kept = ticks.indices.filter { i in
                !ticks[i].label.isEmpty && hours[i].truncatingRemainder(dividingBy: step) == 0 && inside(ticks[i].label, ticks[i].x)
            }
            let apart = zip(kept, kept.dropFirst()).allSatisfy { a, b in
                (ticks[b].x - labelWidth(ticks[b].label) / 2) - (ticks[a].x + labelWidth(ticks[a].label) / 2) >= minimumLabelGap
            }
            if apart { break }
        }
        return ticks.enumerated().map { i, tick in
            Tick(x: tick.x, label: kept.contains(i) ? tick.label : "",
                 date: tick.date.flatMap { inside($0, tick.x) ? $0 : nil }, current: tick.current)
        }
    }

    /// `d.val` as the arithmetic reads it (the server sends numbers): NaN for undefined, 0 for null.
    private static func value(_ slot: JSONValue?) -> Double {
        guard let v = slot?.objectValue?["val"] else { return .nan }
        return Js.number(v)
    }

    /// `s.substr(from, to - from)` by UTF-16 code units, clamped to the string.
    private static func substring(_ s: String, _ from: Int, _ to: Int) -> String {
        let units = Array(s.utf16)
        let a = Swift.min(from, units.count), b = Swift.min(to, units.count)
        return String(decoding: units[a..<b], as: UTF16.self)
    }

    /// JavaScript `parseInt(s)`: leading white space, a sign and the digits before anything else; NaN without digits.
    private static func parseInt(_ s: String) -> Double {
        var chars = Substring(s)
        while let c = chars.first, c.isWhitespace { chars.removeFirst() }
        var negative = false
        if let c = chars.first, c == "+" || c == "-" {
            negative = c == "-"
            chars.removeFirst()
        }
        let digits = chars.prefix { $0.isASCII && $0.isNumber }
        guard !digits.isEmpty, let n = Double(digits) else { return .nan }
        return negative ? -n : n
    }
}
