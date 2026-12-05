import Foundation
import Testing
import TWModel
import TWDomain

/// IOS-HOURLY-KO-01 (#2613): hourly columns widen only for hour labels that would not keep
/// `HourlyChart.minimumHourLabelGap` between neighbours, and the chart's width, day labels and opening offset follow
/// the widened column. Text widths are injected; the app measures them with CoreText.
struct HourlyColumnFitTests {
    @Test func aColumnWidensOnlyWhenTheWidestLabelAndTheGapDoNotFit() {
        let column = 393.0 / 7
        func fit(_ labels: [String], _ width: ((String) -> Double)?) -> Double {
            HourlyChart.fittedColumnWidth(column, bodyWidth: 393, labels: labels, labelWidth: width)
        }
        #expect(fit(["a", "b"], nil) == column)
        #expect(fit([], { _ in 90 }) == column)
        #expect(fit(["a", "b"], { _ in 50 }) == column)
        // 52.5 + 4 > 56.14: six whole columns of at least 56.5 pt fit in 393 pt.
        #expect(fit(["a", "bb"], { $0 == "bb" ? 52.5 : 10 }) == 393.0 / 6)
        // 74.2 + 4: five whole columns of at least 78.2 pt.
        #expect(fit(["오후 12시"], { _ in 74.2 }) == 393.0 / 5)
    }

    static func place() throws -> JSONObject {
        let root = ChartReference.root.appendingPathComponent("ios", isDirectory: true)
        let size = try #require(try FileManager.default.contentsOfDirectory(atPath: root.path).filter { $0.contains("x") }.sorted().first)
        let dir = root.appendingPathComponent(size, isDirectory: true)
        let capture = try JSONValue.parse(Data(contentsOf: dir.appendingPathComponent("capture.json")))
        let fixture = try #require(capture["fixtures"]?.arrayValue?.first?.stringValue)
        let record = try JSONValue.parse(Data(contentsOf: dir.appendingPathComponent("\(fixture).json")))
        return try #require(try WeatherConverter.convert(ChartReference.input(record)))
    }

    /// IOS-HOURLY-KO-03: a widened column is the visible chart divided by the whole number of columns of at least the
    /// widest label plus the gap that fit in it, so the opening scroll (a whole number of columns) ends on a column
    /// edge; labels that fit keep the Cordova column (seven whole columns up to 420 pt, 60 pt above).
    /// (visible width, label width, expected column) in points.
    static let widenings: [(Double, Double, Double)] = [
        (375, 20, 375.0 / 7), (393, 20, 393.0 / 7), (440, 20, 60), (1032, 20, 60),
        (393, 52.73, 393.0 / 6), (375, 52.73, 375.0 / 6), (320, 44, 320.0 / 6),
        (402, 65.75, 402.0 / 5), (393, 65.75, 393.0 / 5), (375, 65.75, 375.0 / 5), (440, 65.75, 440.0 / 6),
        (1032, 65.75, 1032.0 / 14), (60, 65.75, 69.75),
    ]

    @Test(arguments: Self.widenings)
    func widenedColumnsAreWholeColumnsOfTheVisibleChart(_ width: Double, _ label: Double, _ expected: Double) throws {
        let place = try Self.place()
        let texts = try ChartReference.texts("ko")
        let chart = try #require(HourlyChart.build(place: place, metrics: ChartMetrics(bodyWidth: width, bodyHeight: 852), texts: texts,
                                                   precipUnit: "mm", windUnit: "m/s", hourLabelWidth: { _ in label }))
        #expect(abs(chart.columnWidth - expected) < 1e-9, "\(width) pt, \(label) pt labels: column \(chart.columnWidth)")
        #expect(chart.columnWidth >= label + HourlyChart.minimumHourLabelGap - 1e-9)
    }

    @Test func theWidenedColumnMovesTheChartDayLabelsAndOpening() throws {
        let root = ChartReference.root.appendingPathComponent("ios", isDirectory: true)
        let size = try #require(try FileManager.default.contentsOfDirectory(atPath: root.path).filter { $0.contains("x") }.sorted().first)
        let dir = root.appendingPathComponent(size, isDirectory: true)
        let capture = try JSONValue.parse(Data(contentsOf: dir.appendingPathComponent("capture.json")))
        let fixture = try #require(capture["fixtures"]?.arrayValue?.first?.stringValue)
        let record = try JSONValue.parse(Data(contentsOf: dir.appendingPathComponent("\(fixture).json")))
        let place = try #require(try WeatherConverter.convert(ChartReference.input(record)))
        let metrics = ChartMetrics(bodyWidth: 375, bodyHeight: 667)
        let texts = try ChartReference.texts("ko")
        let cordova = try #require(HourlyChart.build(place: place, metrics: metrics, texts: texts, precipUnit: "mm", windUnit: "m/s"))
        let fitting = try #require(HourlyChart.build(place: place, metrics: metrics, texts: texts, precipUnit: "mm", windUnit: "m/s",
                                                     hourLabelWidth: { _ in 20 }))
        #expect(fitting.columnWidth == cordova.columnWidth && fitting.width == cordova.width)
        #expect(fitting.openingOffset == cordova.openingOffset && fitting.dayLabels == cordova.dayLabels)

        let wide = try #require(HourlyChart.build(place: place, metrics: metrics, texts: texts, precipUnit: "mm", windUnit: "m/s",
                                                  hourLabelWidth: { _ in 70 }))
        // 70 + 4 pt: five whole columns of 75 pt in 375 pt.
        let ratio = 75 / cordova.columnWidth
        #expect(wide.columnWidth == 75)
        #expect(wide.hourLabels == cordova.hourLabels)
        #expect(abs(wide.width - cordova.width * ratio) < 1e-9)
        #expect(abs(wide.openingOffset - cordova.openingOffset * ratio) < 1e-9)
        #expect(zip(wide.dayLabels, cordova.dayLabels).allSatisfy { $0.text == $1.text && abs($0.left - $1.left * ratio) < 1e-9 })
        #expect(wide.chart.height == cordova.chart.height && wide.detail.height == cordova.detail.height)
    }
}
