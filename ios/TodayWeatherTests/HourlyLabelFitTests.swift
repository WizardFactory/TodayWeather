import SwiftUI
import Testing
import TWDomain
import TWModel
import UIKit
@testable import TodayWeather

/// IOS-HOURLY-KO-01/03 (#2613 step 2): the Hourly chart's hour labels (`HourlyChartContent`, CLDR hour pattern of the
/// app's language and region) are each drawn completely and separated from their neighbours by a visible gap, in the
/// seven app languages and four regional or fallback tags with wide labels, on narrow and regular iPhone widths, iPad
/// split widths and iPad, for the Seoul and London fixtures; and the chart opens with no label cut at the visible
/// chart's edges. The chart's text is a fixed 17 pt (`CssText.title`) that does not follow Dynamic Type; the rendered
/// check repeats at Large and AX xxxLarge to show the gap holds at both.
@MainActor
struct HourlyLabelFitTests {
    /// The narrowest visible gap between neighbouring hour labels, in points (a quarter of the 16 pt rem, as the Web
    /// chart's `rem / 4`, dcb757e9a).
    static let minimumGap = 4.0

    /// The seven app languages, then regional and fallback tags with wide hour labels (`it-IT` has no catalog: English
    /// with international formats).
    nonisolated static let locales: [(tag: String, region: String)] = [
        ("ko-KR", "KR"), ("en-US", "US"), ("ja-JP", "JP"), ("de-DE", "DE"), ("es-ES", "ES"), ("fr-FR", "FR"), ("pt-BR", "BR"),
        ("en-CA", "CA"), ("es-CO", "CO"), ("es-MX", "MX"), ("it-IT", "IT"),
    ]
    nonisolated static let tags = locales.map(\.tag)

    /// iPad Slide Over (320), iPhone SE/mini class (375), iPhone 17 (393, its 402 pt window), iPhone Pro Max (440, the
    /// 6.9-inch store size), iPad half split (507), iPad Air 11-inch portrait (820), iPad Pro 12.9-inch portrait (1024),
    /// iPad Pro 13-inch portrait (1032, the 13-inch store size).
    nonisolated static let widths = [320.0, 375, 393, 402, 440, 507, 820, 1024, 1032]
    nonisolated static let fixtures = ["kma-seoul", "vc-london"]

    /// The Hourly page's chart for `fixture` as the app builds it (`WeatherPageContent`) for `tag` at `width`.
    static func chart(_ tag: String, region: String, width: Double, fixture: String = "kma-seoul") throws -> HourlyChart {
        let localization = NativeLocale(preferredLanguages: [tag], region: region)
        let catalog = Catalog(code: localization.language, localization: localization)
        let manifest = try References.json("forecast-captures.json")
        let place = try #require(manifest["places"]?[fixture]?.objectValue)
        let converted = try #require(try WeatherConverter.convert(References.json("forecast-\(fixture).input.json")))
        var record = JSONObject()
        for (k, v) in converted where Js.truthy(v) { record[k] = v }
        for key in ["name", "address", "country", "location"] { record[key] = place[key] }
        var scope = ForecastScope(type: .short, metrics: ChartMetrics(bodyWidth: width, bodyHeight: width > 900 ? 1376 : 852),
                                  fahrenheit: false, photoTheme: false,
                                  yesterday: YesterdayText(same: catalog("LOC_SAME_AS_YESTERDAY"), than: catalog("LOC_THAN_YESTERDAY")),
                                  expandShortChart: false)
        scope.open(record, enabledCount: 2, hasPush: false)
        let units = PageUnits(temperature: "C", windSpeed: "m/s", pressure: "hPa", distance: "km", precipitation: "mm", air: "airkorea")
        let content = WeatherPageContent(scope: scope, units: units,
                                         texts: WeatherScreens.texts(catalog, localization: localization))
        return try #require(content.hourly)
    }

    /// Each label's horizontal extent as `HourlyChartContent` draws it: centered in its column, `CssText.title` wide.
    static func frames(_ chart: HourlyChart) -> [ClosedRange<Double>] {
        chart.hourLabels.enumerated().map { i, text in
            let width = CssText.width(CssText.line([(text, CssText.title)], color: CssColor(0)))
            let center = (Double(i) + 0.5) * chart.columnWidth
            return (center - width / 2)...(center + width / 2)
        }
    }

    @Test(arguments: tags, widths)
    func hourLabelsAreCompleteAndSeparated(_ tag: String, _ width: Double) throws {
        let region = try #require(Self.locales.first { $0.tag == tag }?.region)
        var lines: [String] = []
        for fixture in Self.fixtures {
            let chart = try Self.chart(tag, region: region, width: width, fixture: fixture)
            let frames = Self.frames(chart)
            try #require(frames.count > 2)
            let report = zip(chart.hourLabels, frames).map { "\($0)@\(String(format: "%.1f–%.1f", $1.lowerBound, $1.upperBound))" }
            let gaps = zip(frames, frames.dropFirst()).map { $1.lowerBound - $0.upperBound }
            let narrowest = gaps.min() ?? 0
            lines.append("\(tag)\t\(width)\t\(fixture)\tcolumn=\(chart.columnWidth)\tminGap=\(narrowest)\t\(report)")
            // Fully drawn: inside the chart's content, from the first label's left edge to the last one's right edge.
            #expect(frames.first!.lowerBound >= 0, "\(tag) \(width) \(fixture): the first label starts before the chart \(report)")
            #expect(frames.last!.upperBound <= chart.width, "\(tag) \(width) \(fixture): the last label ends after the chart \(report)")
            #expect(narrowest >= Self.minimumGap - 0.01,
                    "\(tag) \(width) \(fixture): column \(chart.columnWidth), narrowest gap \(narrowest) pt \(report)")
        }
        Attachment.record(Data(lines.joined(separator: "\n").utf8), named: "hourly-labels-\(tag)-\(Int(width)).txt")
    }

    /// IOS-HOURLY-KO-03/05: at the opening scroll (`OpeningScrollView`: one column before the current hour, snapped
    /// down to a whole point, limited by the content's end) no hour label is cut at the visible chart's edges, at every
    /// width and in every locale: the visible chart holds whole columns. Checked on the label extents and on the pixels
    /// `HourlyChartFrame` (what the scroll view shows) draws at the visible width. Up to 420 pt, labels that fit keep
    /// the Cordova column (a seventh of the width) exactly.
    @Test(arguments: tags, widths)
    func theOpeningScrollShowsWholeLabels(_ tag: String, _ width: Double) throws {
        let region = try #require(Self.locales.first { $0.tag == tag }?.region)
        var lines: [String] = []
        for fixture in Self.fixtures {
            let chart = try Self.chart(tag, region: region, width: width, fixture: fixture)
            let offset = min(OpeningScrollView<EmptyView>.scrollPosition(chart.openingOffset), max(0, chart.width - width))
            let visible = offset...(offset + width)
            let cut = zip(chart.hourLabels, Self.frames(chart)).filter { _, f in
                (f.lowerBound < visible.lowerBound && f.upperBound > visible.lowerBound)
                    || (f.lowerBound < visible.upperBound && f.upperBound > visible.upperBound)
            }.map { "\($0.0)@\(String(format: "%.1f–%.1f", $0.1.lowerBound - offset, $0.1.upperBound - offset))" }
            let cordova = ChartPosition.columnWidth(width)
            let widest = chart.hourLabels.map(CssText.hourLabelWidth).max() ?? 0
            let columns = width / chart.columnWidth
            let view = HourlyChartFrame(chart: chart, expanded: false, offset: offset, colors: .light)
                .frame(width: width)
                .background(Color.white)
            let renderer = ImageRenderer(content: view)
            renderer.proposedSize = ProposedViewSize(width: width, height: nil)
            renderer.scale = 2
            let image = try #require(renderer.uiImage)
            let layout = HourlyChartLayout(chart, expanded: false)
            let ink = try InkColumns(image, rows: (layout.hourRowTop + 8)...(layout.hourRowTop + 2 + 17))
            let edgeInk = [ink.blankRun(around: 0), ink.blankRun(around: width)]
            lines.append("\(tag)\t\(width)\t\(fixture)\tcordova=\(cordova)\tcolumn=\(chart.columnWidth)\tvisibleColumns=\(columns)"
                         + "\toffset=\(offset)\tcut=\(cut)\tedgeBlank=\(edgeInk)")
            #expect(cut.isEmpty, "\(tag) \(width) \(fixture): labels cut at the opening scroll \(cut), \(columns) columns visible")
            #expect(edgeInk.allSatisfy { $0 > 0 }, "\(tag) \(width) \(fixture): ink at the visible edge \(edgeInk)")
            if width <= 420 && widest + HourlyChart.minimumHourLabelGap <= cordova {
                #expect(chart.columnWidth == cordova, "\(tag) \(width) \(fixture): \(chart.columnWidth) is not the Cordova \(cordova)")
            }
            if ["ko-KR", "de-DE", "en-US"].contains(tag), fixture == "kma-seoul", [375.0, 393, 402, 440, 1032].contains(width) {
                Attachment.record(try #require(image.pngData()), named: "hourly-opening-\(tag)-\(Int(width)).png")
            }
        }
        Attachment.record(Data(lines.joined(separator: "\n").utf8), named: "hourly-opening-\(tag)-\(Int(width)).txt")
    }

    /// The drawn pixels: in the hour row, each boundary between two columns lies in an ink-free run at least
    /// `minimumGap` wide, at Large and at AX xxxLarge.
    @Test(arguments: tags, [false, true])
    func renderedHourLabelsKeepAVisibleGap(_ tag: String, _ largest: Bool) throws {
        let size: DynamicTypeSize = largest ? .accessibility5 : .large
        let region = try #require(Self.locales.first { $0.tag == tag }?.region)
        for width in [375.0, 393.0] {
            let chart = try Self.chart(tag, region: region, width: width)
            let layout = HourlyChartLayout(chart, expanded: false)
            let view = HourlyChartContent(chart: chart, expanded: false, colors: .light)
                .background(Color.white)
                .environment(\.dynamicTypeSize, size)
            // ImageRenderer draws the view's own pixels, independent of the simulator screen's width.
            let renderer = ImageRenderer(content: view)
            renderer.scale = 3
            let image = try #require(renderer.uiImage)
            #expect(abs(image.size.width - chart.width) < 0.5, "\(tag) \(width) \(size): rendered \(image.size)")
            let ink = try InkColumns(image, rows: (layout.hourRowTop + 8)...(layout.hourRowTop + 2 + 17))
            let frames = Self.frames(chart)
            var gaps: [Double] = []
            for i in 1..<frames.count {
                gaps.append(ink.blankRun(around: Double(i) * chart.columnWidth))
            }
            Attachment.record(try #require(image.pngData()), named: "hourly-labels-\(tag)-\(Int(width))-\(size).png")
            #expect((gaps.min() ?? 0) >= Self.minimumGap - 0.5,
                    "\(tag) \(width) \(size): ink gaps \(gaps.map { String(format: "%.1f", $0) })")
        }
    }

    /// The rule depends only on the widest label, so the other hour cycle of each language (`-u-hc-h12` and
    /// `-u-hc-h23`) fits too. The app does not show it today: `NativeLocale.formatLocale` is built from the app
    /// language and region, so the device's 24-Hour Time switch does not change the chart's pattern.
    @Test(arguments: tags)
    func bothHourCyclesFitTheSameRule(_ tag: String) throws {
        var lines: [String] = []
        for cycle in ["h12", "h23"] {
            let formatter = DateFormatter()
            formatter.locale = Locale(identifier: "\(tag)-u-hc-\(cycle)")
            formatter.timeZone = .gmt
            formatter.setLocalizedDateFormatFromTemplate("j")
            let labels = stride(from: 0, to: 24, by: 3).map { formatter.string(from: Date(timeIntervalSince1970: Double($0) * 3600)) }
            let widest = try #require(labels.map(CssText.hourLabelWidth).max())
            for width in Self.widths {
                let column = HourlyChart.fittedColumnWidth(ChartPosition.columnWidth(width), bodyWidth: width, labels: labels,
                                                           labelWidth: CssText.hourLabelWidth)
                #expect(column - widest >= HourlyChart.minimumHourLabelGap - 0.01, "\(tag) \(cycle) \(width): \(labels)")
                lines.append("\(tag)\t\(cycle)\t\(width)\tcolumn=\(column)\twidest=\(widest)\t\(labels)")
            }
        }
        Attachment.record(Data(lines.joined(separator: "\n").utf8), named: "hour-cycles-\(tag).txt")
    }
}

/// Which pixel columns of an image hold ink (not white) within a band of rows, in points.
struct InkColumns {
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

    /// The width in points of the ink-free run of columns containing `x` (0 when `x` is inked).
    func blankRun(around x: Double) -> Double {
        let i = min(inked.count - 1, max(0, Int((x * scale).rounded())))
        guard !inked[i] else { return 0 }
        var left = i, right = i
        while left > 0 && !inked[left - 1] { left -= 1 }
        while right < inked.count - 1 && !inked[right + 1] { right += 1 }
        return Double(right - left + 1) / scale
    }
}
