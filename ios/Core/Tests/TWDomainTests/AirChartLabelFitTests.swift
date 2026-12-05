import Foundation
import Testing
import TWDomain
import TWModel

/// IOS-HOURLY-KO-02 (#2613 step 2): with label widths, the Air chart keeps only the hour labels it can draw whole inside
/// the chart and at least `AirChart.minimumLabelGap` apart, widening the three-hour step; the ticks and bars stay. Text
/// widths are injected; the app measures them with CoreText.
struct AirChartLabelFitTests {
    /// 25 hourly slots from 12:00 to 12:00 the next day, as the Seoul air page shows.
    static let series = AirSeries(data: (0..<25).map { i in
        let day = i < 12 ? "07" : "08"
        return .object(JSONObject([("date", .string("2026-11-\(day) " + String(format: "%02d:00", (12 + i) % 24))),
                                   ("val", .number(20 + Double(i))), ("grade", .number(1))]))
    }, maxValue: 250)

    static func chart(width: Double, labelWidth: ((String) -> Double)?) -> AirChart {
        AirChart.build(series, standard: AirQuality.standard("airkorea"), hour: "시", width: width, labelWidth: labelWidth)
    }

    static func extents(_ chart: AirChart, _ w: (String) -> Double) -> [(Double, Double)] {
        chart.ticks.filter { !$0.label.isEmpty }.map { ($0.x - w($0.label) / 2, $0.x + w($0.label) / 2) }
    }

    @Test func labelsThatFitKeepTheCordovaSteps() {
        let cordova = Self.chart(width: 393, labelWidth: nil)
        #expect(cordova.ticks.map(\.label).filter { !$0.isEmpty }.count == 9)
        let fitting = Self.chart(width: 393, labelWidth: { _ in 10 })
        #expect(fitting == cordova)
    }

    @Test func wideLabelsTakeALongerStepAndLeaveTheEdges() throws {
        let w: (String) -> Double = { _ in 50 }
        let cordova = Self.chart(width: 375, labelWidth: nil)
        let chart = Self.chart(width: 375, labelWidth: w)
        // (375 - 10) / 25 = 14.6 pt bands: 43.8 pt between three-hour labels, 87.6 between six-hour ones.
        #expect(chart.ticks.map(\.x) == cordova.ticks.map(\.x) && chart.bars == cordova.bars)
        #expect(chart.ticks.map(\.date) == cordova.ticks.map(\.date))
        let labels = chart.ticks.map(\.label).filter { !$0.isEmpty }
        #expect(labels == ["18시", "0시", "6시"], "12시 at x 12.3 would start before the chart; 12시 at the end after it")
        let extents = Self.extents(chart, w)
        #expect(extents.allSatisfy { $0.0 >= 0 && $0.1 <= 375 })
        #expect(zip(extents, extents.dropFirst()).allSatisfy { $1.0 - $0.1 >= AirChart.minimumLabelGap })
    }

    /// 24 hourly slots from `start` o'clock, as the air series spans (12 hours before the current hour to 11 after):
    /// midnight is slot `(24 - start) % 24`.
    static func series(start: Int) -> AirSeries {
        AirSeries(data: (0..<24).map { i in
            let hour = (start + i) % 24
            let day = start + i < 24 ? "07" : "08"
            return .object(JSONObject([("date", .string("2026-11-\(day) " + String(format: "%02d:00", hour))),
                                       ("val", .number(20 + Double(i))), ("grade", .number(1))]))
        }, maxValue: 250)
    }

    /// IOS-AIRAXIS-01/02: for every start hour (midnight at slot 0, 1, 12, 23 and all others) and narrow to wide charts,
    /// with en-US-like (36 pt hours, 24 pt dates) and ko-KR-like (51 pt hours, 26 pt dates) widths: a date is drawn only
    /// under a drawn hour label, at least two hour labels are drawn (two fit at these widths), and every drawn label is
    /// inside the chart and at least the gap from its neighbours.
    @Test(arguments: Array(0..<24), [(36.0, 24.0), (51.0, 26.0)])
    func everyStartHourKeepsTwoSpacedLabelsAndNoLoneDate(_ start: Int, _ widths: (Double, Double)) {
        let (hourWidth, dateWidth) = widths
        let w: (String) -> Double = { $0.contains(".") ? dateWidth : hourWidth }
        for width in [210.0, 320, 375, 440] {
            let chart = AirChart.build(Self.series(start: start), standard: AirQuality.standard("airkorea"), hour: "시",
                                       width: width, labelWidth: w)
            let report = chart.ticks.enumerated().filter { !$0.element.label.isEmpty || $0.element.date != nil }
                .map { "\($0.offset):\($0.element.label)/\($0.element.date ?? "-")" }
            let at = "start \(start), \(hourWidth) pt labels, \(width) pt: \(report)"
            #expect(chart.ticks.allSatisfy { $0.date == nil || !$0.label.isEmpty }, "a date without its hour, \(at)")
            let extents = Self.extents(chart, w)
            #expect(extents.count >= 2, "fewer than two hour labels, \(at)")
            #expect(extents.allSatisfy { $0.0 >= 0 && $0.1 <= width }, "\(at)")
            #expect(zip(extents, extents.dropFirst()).allSatisfy { $1.0 - $0.1 >= AirChart.minimumLabelGap }, "\(at)")
            let dates = chart.ticks.compactMap { t in t.date.map { (t.x - w($0) / 2, t.x + w($0) / 2) } }
            #expect(dates.allSatisfy { $0.0 >= 0 && $0.1 <= width }, "\(at)")
        }
    }

    @Test func aDateThatWouldLeaveTheChartIsNotDrawn() {
        // Midnight is the 13th slot here; a 400 pt wide date cannot fit around it in a 393 pt chart.
        let chart = Self.chart(width: 393, labelWidth: { $0.contains(".") ? 400 : 10 })
        #expect(chart.ticks.allSatisfy { $0.date == nil })
        #expect(chart.ticks.map(\.label).filter { !$0.isEmpty }.count == 9)
    }
}
