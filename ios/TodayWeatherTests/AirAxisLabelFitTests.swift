import Foundation
import SwiftUI
import Testing
import TWDomain
import TWModel
import UIKit
@testable import TodayWeather

/// IOS-HOURLY-KO-02 (#2613 step 2): the Air tab's hourly chart (`AirChartView`) draws its hour labels (CLDR hour pattern
/// of the app's language and region, 13 pt) and its date labels completely inside the chart, separated from each other
/// by a visible gap of at least `minimumGap`, in the seven app languages on narrow, regular and large iPhone widths and
/// on iPad. `axisLabelsAreCompleteAndSeparated` measures only the drawn pixels: a label cut at the chart's edge leaves
/// ink in the edge column, and ink grouped across blank runs narrower than `minimumGap` must not form a group wider than
/// the widest label (a blank inside a label can split one, so this catches only some collisions).
/// `theDrawnLabelsAreTheFittedOnes` checks every gap on the label extents and that the drawn ink lies within them.
@MainActor
struct AirAxisLabelFitTests {
    /// The same gap as the Hourly chart's hour labels (`rem / 4` on the Web, dcb757e9a; 4 dp on Android #3351).
    static let minimumGap = 4.0

    static let locales: [(tag: String, region: String)] = [
        ("ko-KR", "KR"), ("en-US", "US"), ("ja-JP", "JP"), ("de-DE", "DE"), ("es-ES", "ES"), ("fr-FR", "FR"), ("pt-BR", "BR"),
    ]

    /// The Seoul air page as the app builds it for `tag` at `width` (`AirPageContent`).
    static func content(_ tag: String, region: String, width: Double) throws -> AirPageContent {
        let localization = NativeLocale(preferredLanguages: [tag], region: region)
        let catalog = Catalog(code: localization.language, localization: localization)
        let scope = try AirScreenshotTests.scope("kma-seoul", width: width, height: width > 900 ? 1376 : 852)
        return AirPageContent(scope: scope, texts: WeatherScreens.texts(catalog, localization: localization))
    }

    /// Widths: iPhone SE/mini class (375), iPhone 17 (393, its 402 pt window), iPhone 17 Pro Max (440, the store-04
    /// capture), iPad Pro 13-inch portrait (1032).
    @Test(arguments: ["ko-KR", "en-US", "ja-JP", "de-DE", "es-ES", "fr-FR", "pt-BR"])
    func axisLabelsAreCompleteAndSeparated(_ tag: String) throws {
        let region = try #require(Self.locales.first { $0.tag == tag }?.region)
        var lines: [String] = []
        for width in [375.0, 393.0, 402.0, 440.0, 1032.0] {
            let content = try Self.content(tag, region: region, width: width)
            let series = try #require(content.series, "\(tag) \(width): the Seoul page has an hourly series")
            // Every label the chart can show, at the Cordova three-hour step: the widest one bounds a single label's ink.
            let cordova = AirChart.build(series, standard: content.standard, hour: content.hour, width: width,
                                         localization: content.localization)
            func widest(_ texts: [String]) -> Double {
                texts.map { CssText.width(CssText.line([($0, 13)], color: CssColor(0))) }.max() ?? 0
            }
            let hourWidest = widest(cordova.ticks.map(\.label).filter { !$0.isEmpty })
            let dateWidest = widest(cordova.ticks.compactMap(\.date))
            try #require(hourWidest > 0)

            let view = AirChartView(series: series, standard: content.standard, hour: content.hour,
                                    colors: AirColors.of(.light), localization: content.localization)
                .frame(width: width)
                .background(Color.white)
            let renderer = ImageRenderer(content: view)
            renderer.proposedSize = ProposedViewSize(width: width, height: 100)
            renderer.scale = 3
            let image = try #require(renderer.uiImage)
            #expect(abs(image.size.width - width) < 0.5, "\(tag) \(width): rendered \(image.size)")
            // The hour row: 13 pt text with its baseline 0.71 em under y 9 below the axis (65); the dates 1.065 em lower.
            let bottom = cordova.bottom
            for (row, rows, limit) in [("hour", (bottom + 8)...(bottom + 22), hourWidest),
                                       ("date", (bottom + 23)...(bottom + 34), dateWidest)] {
                let ink = try AirAxisInk(image, rows: rows)
                let groups = ink.groups(joiningBlankRunsUnder: Self.minimumGap)
                let report = groups.map { String(format: "%.1f–%.1f", $0.lowerBound, $0.upperBound) }
                lines.append("\(tag)\t\(width)\t\(row)\twidest=\(String(format: "%.1f", limit))\t\(report)")
                if row == "hour" { #expect(groups.count >= 2, "\(tag) \(width): hour labels drawn \(report)") }
                #expect(!ink.inked(at: 0.2) && !ink.inked(at: width - 0.2),
                        "\(tag) \(width): a \(row) label is cut at the chart's edge \(report)")
                for group in groups {
                    #expect(group.upperBound - group.lowerBound <= limit + 1,
                            "\(tag) \(width): \(row) labels closer than \(Self.minimumGap) pt \(report)")
                }
            }
            if tag == "ko-KR" || width == 375 {
                Attachment.record(try #require(image.pngData()), named: "air-axis-\(tag)-\(Int(width)).png")
            }
        }
        Attachment.record(Data(lines.joined(separator: "\n").utf8), named: "air-axis-\(tag).txt")
    }

    /// The labels as the view builds them (`AirChartView`: `AirChartCanvas.labelWidth`) against the Cordova step: every
    /// drawn label lies inside the chart and at least `minimumGap` from its neighbours, and every inked column of the
    /// rendered hour row lies inside a drawn label's extent. The Cordova frames' narrowest gap and edge overflow are
    /// recorded for comparison.
    @Test(arguments: ["ko-KR", "en-US", "ja-JP", "de-DE", "es-ES", "fr-FR", "pt-BR"])
    func theDrawnLabelsAreTheFittedOnes(_ tag: String) throws {
        let region = try #require(Self.locales.first { $0.tag == tag }?.region)
        var lines: [String] = []
        for width in [375.0, 393.0, 402.0, 440.0, 1032.0] {
            let content = try Self.content(tag, region: region, width: width)
            let series = try #require(content.series)
            func build(_ measure: ((String) -> Double)?) -> AirChart {
                AirChart.build(series, standard: content.standard, hour: content.hour, width: width,
                               localization: content.localization, labelWidth: measure)
            }
            func frames(_ chart: AirChart, _ text: (AirChart.Tick) -> String?) -> [ClosedRange<Double>] {
                chart.ticks.compactMap { tick in
                    guard let t = text(tick), !t.isEmpty else { return nil }
                    let half = AirChartCanvas.labelWidth(t) / 2
                    return (tick.x - half)...(tick.x + half)
                }
            }
            func narrowest(_ f: [ClosedRange<Double>]) -> Double {
                zip(f, f.dropFirst()).map { $1.lowerBound - $0.upperBound }.min() ?? .infinity
            }
            let cordova = frames(build(nil), { $0.label })
            let chart = build(AirChartCanvas.labelWidth)
            let fitted = frames(chart, { $0.label })
            let dates = frames(chart, { $0.date })
            let report = chart.ticks.filter { !$0.label.isEmpty }.map { "\($0.label)@\(String(format: "%.1f", $0.x))" }
            let before = String(format: "cordova: %d labels, narrowest gap %.1f, first starts at %.1f, last ends %.1f past the edge",
                                cordova.count, narrowest(cordova), cordova.first?.lowerBound ?? 0,
                                (cordova.last?.upperBound ?? 0) - width)
            let after = String(format: "fitted: %d labels, narrowest gap %.1f", fitted.count, narrowest(fitted))
            lines.append("\(tag)\t\(width)\t\(before)\t\(after)\t\(report)")
            #expect(fitted.count >= 2, "\(tag) \(width): \(report)")
            #expect((fitted + dates).allSatisfy { $0.lowerBound >= 0 && $0.upperBound <= width }, "\(tag) \(width): \(report)")
            #expect(narrowest(fitted) >= Self.minimumGap - 0.01, "\(tag) \(width): \(report)")

            let view = AirChartView(series: series, standard: content.standard, hour: content.hour,
                                    colors: AirColors.of(.light), localization: content.localization)
                .frame(width: width)
                .background(Color.white)
            let renderer = ImageRenderer(content: view)
            renderer.proposedSize = ProposedViewSize(width: width, height: 100)
            renderer.scale = 3
            let ink = try AirAxisInk(try #require(renderer.uiImage), rows: (chart.bottom + 8)...(chart.bottom + 22))
            let stray = ink.inked.indices.filter { ink.inked[$0] }.map { (Double($0) + 0.5) / ink.scale }
                .filter { x in !fitted.contains { ($0.lowerBound - 1)...($0.upperBound + 1) ~= x } }
            #expect(stray.isEmpty, "\(tag) \(width): ink outside the drawn labels at \(stray.prefix(5)) \(report)")
        }
        Attachment.record(Data(lines.joined(separator: "\n").utf8), named: "air-axis-frames-\(tag).txt")
    }

    /// IOS-AIRAXIS-01/02: the series with midnight at its first, second, middle and last slot (the Air tab opened at
    /// 12:00, 11:00, 00:00 and 13:00), as the view builds the chart: no date is drawn without its hour label, and at
    /// least two hour labels are drawn inside the chart and apart. The renders with midnight at an edge are recorded.
    @Test(arguments: ["en-US", "de-DE", "ko-KR", "fr-FR"])
    func midnightAtAnEdgeDrawsNoLoneDate(_ tag: String) throws {
        let region = try #require(Self.locales.first { $0.tag == tag }?.region)
        let localization = NativeLocale(preferredLanguages: [tag], region: region)
        let texts = WeatherScreens.texts(Catalog(code: localization.language, localization: localization), localization: localization)
        var lines: [String] = []
        for start in [0, 23, 12, 1] {
            let series = AirSeries(data: (0..<24).map { i in
                let day = start + i < 24 ? "07" : "08"
                return .object(JSONObject([("date", .string("2026-11-\(day) " + String(format: "%02d:00", (start + i) % 24))),
                                           ("val", .number(20 + Double(i))), ("grade", .number(1))]))
            }, maxValue: 250)
            for width in [320.0, 375, 440] {
                let chart = AirChart.build(series, standard: AirQuality.standard("airkorea"), hour: texts["LOC_HOUR"], width: width,
                                           localization: localization, labelWidth: AirChartCanvas.labelWidth)
                let shown = chart.ticks.enumerated().filter { !$0.element.label.isEmpty || $0.element.date != nil }
                    .map { "\($0.offset):\($0.element.label)/\($0.element.date ?? "-")" }
                lines.append("\(tag)\tstart \(start)\t\(width)\t\(shown)")
                #expect(chart.ticks.allSatisfy { $0.date == nil || !$0.label.isEmpty }, "\(tag) start \(start) \(width): \(shown)")
                let frames = chart.ticks.filter { !$0.label.isEmpty }.map { t -> ClosedRange<Double> in
                    let half = AirChartCanvas.labelWidth(t.label) / 2
                    return (t.x - half)...(t.x + half)
                }
                #expect(frames.count >= 2 && frames.allSatisfy { $0.lowerBound >= 0 && $0.upperBound <= width }
                        && zip(frames, frames.dropFirst()).allSatisfy { $1.lowerBound - $0.upperBound >= Self.minimumGap - 0.01 },
                        "\(tag) start \(start) \(width): \(shown)")
                if start == 0 || start == 1 {
                    let view = AirChartView(series: series, standard: AirQuality.standard("airkorea"), hour: texts["LOC_HOUR"],
                                            colors: AirColors.of(.light), localization: localization)
                        .frame(width: width)
                        .background(Color.white)
                    let renderer = ImageRenderer(content: view)
                    renderer.proposedSize = ProposedViewSize(width: width, height: 100)
                    renderer.scale = 3
                    Attachment.record(try #require(renderer.uiImage?.pngData()), named: "air-midnight-\(tag)-start\(start)-\(Int(width)).png")
                }
            }
        }
        Attachment.record(Data(lines.joined(separator: "\n").utf8), named: "air-midnight-\(tag).txt")
    }
}

/// Which pixel columns of an image hold ink (not white) within a band of rows, in points.
struct AirAxisInk {
    let scale: Double
    let inked: [Bool]

    init(_ image: UIImage, rows: ClosedRange<Double>) throws {
        let cg = try #require(image.cgImage)
        scale = Double(image.scale)
        let width = cg.width, height = cg.height
        var pixels = [UInt8](repeating: 0, count: width * height * 4)
        let drawn = pixels.withUnsafeMutableBytes { buffer -> Bool in
            guard let context = CGContext(data: buffer.baseAddress, width: width, height: height, bitsPerComponent: 8,
                                          bytesPerRow: width * 4, space: CGColorSpaceCreateDeviceRGB(),
                                          bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else { return false }
            // A bitmap context's first buffer row is the image's top row.
            context.draw(cg, in: CGRect(x: 0, y: 0, width: width, height: height))
            return true
        }
        try #require(drawn)
        let top = max(0, Int(rows.lowerBound * scale)), bottom = min(height - 1, Int(rows.upperBound * scale))
        var inked = [Bool](repeating: false, count: width)
        for x in 0..<width {
            for y in top...bottom {
                let p = (y * width + x) * 4
                if Int(pixels[p]) + Int(pixels[p + 1]) + Int(pixels[p + 2]) < 3 * 200 { inked[x] = true; break }
            }
        }
        self.inked = inked
    }

    func inked(at x: Double) -> Bool {
        inked[min(inked.count - 1, max(0, Int(x * scale)))]
    }

    /// The inked extents in points, joining two runs when the blank between them is narrower than `gap`.
    func groups(joiningBlankRunsUnder gap: Double) -> [ClosedRange<Double>] {
        var out: [ClosedRange<Double>] = []
        var start: Int?, end = 0
        for (x, ink) in inked.enumerated() where ink {
            if let s = start, Double(x - end - 1) / scale < gap {
                start = s
            } else if let s = start {
                out.append(Double(s) / scale...Double(end + 1) / scale)
                start = x
            } else {
                start = x
            }
            end = x
        }
        if let s = start { out.append(Double(s) / scale...Double(end + 1) / scale) }
        return out
    }
}
