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
        #expect(HourlyChart.fittedColumnWidth(column, labels: ["a", "b"], labelWidth: nil) == column)
        #expect(HourlyChart.fittedColumnWidth(column, labels: [], labelWidth: { _ in 90 }) == column)
        #expect(HourlyChart.fittedColumnWidth(column, labels: ["a", "b"], labelWidth: { _ in 50 }) == column)
        // 52.5 + 4 > 56.14: the widest label plus the gap, rounded up to a whole point.
        #expect(HourlyChart.fittedColumnWidth(column, labels: ["a", "bb"], labelWidth: { $0 == "bb" ? 52.5 : 10 }) == 57)
        #expect(HourlyChart.fittedColumnWidth(column, labels: ["오후 12시"], labelWidth: { _ in 74.2 }) == 79)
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
        let ratio = 74 / cordova.columnWidth
        #expect(wide.columnWidth == 74)
        #expect(wide.hourLabels == cordova.hourLabels)
        #expect(abs(wide.width - cordova.width * ratio) < 1e-9)
        #expect(abs(wide.openingOffset - cordova.openingOffset * ratio) < 1e-9)
        #expect(zip(wide.dayLabels, cordova.dayLabels).allSatisfy { $0.text == $1.text && abs($0.left - $1.left * ratio) < 1e-9 })
        #expect(wide.chart.height == cordova.chart.height && wide.detail.height == cordova.detail.height)
    }
}
