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

    @Test func aDateThatWouldLeaveTheChartIsNotDrawn() {
        // Midnight is the 13th slot here; a 400 pt wide date cannot fit around it in a 393 pt chart.
        let chart = Self.chart(width: 393, labelWidth: { $0.contains(".") ? 400 : 10 })
        #expect(chart.ticks.allSatisfy { $0.date == nil })
        #expect(chart.ticks.map(\.label).filter { !$0.isEmpty }.count == 9)
    }
}
