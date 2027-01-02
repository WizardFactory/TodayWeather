import Foundation
import SwiftUI
import Testing
import TWData
import TWDomain
import TWModel
import UIKit
@testable import TodayWeather

extension HostedShellTests {
/// IOS-NUM-01 (#2613 step 2): the "from yesterday" temperature difference in the Hourly weather details uses the
/// decimal separator of the app's language and region, as every other number of the page does (`ChartTexts.decimal`,
/// the hero temperature's `decimalSeparator`). The Seoul fixture is 3.3 °C now and 5.6 °C yesterday: -2.3.
@MainActor
struct YesterdayDeltaLocaleTests {
    @Test(arguments: ["ko-KR", "en-US", "ja-JP", "de-DE", "es-ES", "fr-FR", "pt-BR"])
    func theFromYesterdayDifferenceUsesTheResolvedDecimalSeparator(_ tag: String) async throws {
        let size = CGSize(width: 393, height: 852)
        let f = Self.fixture(tag, body: WeatherTabTests.body("kma-seoul"), size: size)
        let hosted = try HostedView(ShellView(model: f.shell, content: f.screens.content), size: size)
        defer { hosted.close() }
        f.screens.handle(.launch)
        try #require(await AirLiveTests.wait(8) { hosted.element("forecast-hero-temperature") != nil })
        let page = try #require(f.screens.pageContent(for: .forecast, size: size)?.page)
        let catalog = Catalog(locale: f.shell.locale)
        let row = try #require(page.detailWeather?.first { $0.image.name == "temp_50.png" })
        let text = row.text.map(\.text).joined()
        let separator = try #require(page.hero?.decimalSeparator)
        let delta = "-" + catalog.localization.number(2.3, maximumFractionDigits: 1)
        let template = catalog("LOC_THAN_YESTERDAY")
        let expected = try #require(template.range(of: "%s").map { template.replacingCharacters(in: $0, with: delta) })
        Attachment.record(Data("\(tag)\tseparator=\(separator)\t\(text)".utf8), named: "yesterday-delta-\(tag).txt")
        #expect(delta.contains(separator), "\(tag): \(delta) and the hero's separator \(separator)")
        #expect(text == expected, "\(tag): \(text)")
        let element = try await hosted.visibleElement("forecast-detail-temp_50.png")
        #expect(element.accessibilityLabel?.contains(delta) == true, "\(tag): \(element.accessibilityLabel ?? "nil")")
    }

    /// The hosted proof on an iPad window in German (comma locale): the weather details list, the hourly AQI row and the
    /// current air values.
    /// The served Seoul response carries what server1 answers for `Accept-Language: de-DE` in the two fields the app
    /// passes through (`current.wdd` from `UnitConverter.wdd2Str`, the AQI grade `str` from `airGrade2Str`, both via
    /// server/locales/de.json `LOC_N` "N" and `LOC_GOOD` "Gut"); the offline fixture holds the Korean answer.
    @Test func germanIPadWeatherDetailsAndHourlyAQI() async throws {
        let screen = try #require(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first?.screen)
        let size = screen.bounds.size
        let f = Self.fixture("de-DE", body: try Self.germanSeoul(), size: size)
        let hosted = try HostedView(ShellView(model: f.shell, content: f.screens.content)
            .modifier(RegionalWeatherSheet(screens: f.screens)), size: size)
        defer { hosted.close() }
        f.screens.handle(.launch)
        try #require(await AirLiveTests.wait(8) { hosted.element("forecast-hero-temperature") != nil })
        try await hosted.settle(300)
        let page = try #require(f.screens.pageContent(for: .forecast, size: size)?.page)
        let details = (page.detailWeather ?? []).map { $0.text.map(\.text).joined() }
        let aqi = (page.hourlyAqi ?? []).map { "\($0.heading)|\($0.grade)" }
        let air = (page.detailAir ?? []).map { $0.text.map(\.text).joined() }
        Attachment.record(Data((["device=\(UIDevice.current.model) window=\(size)"] + details + aqi + air).joined(separator: "\n").utf8),
                          named: "de-ipad-details-and-hourly-aqi.txt")
        // The wind row is 2,3 m/s too: find the difference by its icon.
        let difference = try #require(page.detailWeather?.first { $0.image.name == "temp_50.png" }).text.map(\.text).joined()
        #expect(difference.contains("-2,3") && !difference.contains("2.3"), "\(difference)")
        #expect(details.contains { $0.hasPrefix("Wind N ") }, "\(details)")
        #expect(!aqi.isEmpty && aqi.allSatisfy { $0.hasSuffix("|Gut") }, "\(aqi)")
        // IOS-NUM-03: the pollutant values keep Cordova's three decimals with the German separator (CO 0.6 ppm).
        #expect(air.contains { $0.contains("(0,600ppm") } && !air.contains { $0.contains("0.600") }, "\(air)")
        _ = try await hosted.visibleElement("forecast-detail-temp_50.png")
        try await hosted.settle(200)
        try Self.capture(hosted, "de-ipad-weather-details")
        _ = try await hosted.visibleElement("regional-inline-air")
        try hosted.tap("regional-inline-air")
        try #require(await AirLiveTests.wait(5) { hosted.element("regional-air-sheet") != nil })
        let hourly = try await hosted.visibleElement("regional-station-modeled-0")
        #expect(hourly.accessibilityLabel?.contains("AQI") == true)
        try Self.capture(hosted, "de-ipad-hourly-aqi-row")
    }

    typealias Fixture = (server: WeatherTabTests.Server, shell: ShellModel, screens: WeatherScreens)

    static func fixture(_ tag: String, body: Data, size: CGSize) -> Fixture {
        let shell = ShellFixture.shell(ShellFixture.state(), languages: [tag])
        let server = WeatherTabTests.Server { _ in .answer(0.01, body) }
        let repository = WeatherRepository(baseURL: "https://offline-fixture.test", cacheDirectory: nil, http: server)
        let language = shell.locale.acceptLanguage
        let session = WeatherSession(repository: repository, holder: shell.holder, acceptLanguage: { language })
        return (server, shell, WeatherScreens(session: session, shell: shell, screenSize: size))
    }

    /// The Seoul fixture with server1's German values for the wind direction and the air grades.
    static func germanSeoul() throws -> Data {
        guard case .object(var root) = try JSONValue.parse(WeatherTabTests.body("kma-seoul")) else { throw CocoaError(.coderInvalidValue) }
        func germanGrades(_ value: JSONValue) -> JSONValue {
            switch value {
            case .object(let object):
                var out = JSONObject()
                for (key, child) in object {
                    let isGrade = key == "str" || key.hasSuffix("Str")
                    out[key] = isGrade && child.stringValue == "좋음" ? .string("Gut") : germanGrades(child)
                }
                return .object(out)
            case .array(let items): return .array(items.map(germanGrades))
            default: return value
            }
        }
        root["airInfoList"] = root["airInfoList"].map(germanGrades)
        if case .object(var current)? = root["current"] {
            #expect(current["wdd"]?.stringValue == "북")
            current["wdd"] = .string("N")
            if let arpltn = current["arpltn"] { current["arpltn"] = germanGrades(arpltn) }
            root["current"] = .object(current)
        }
        return Data(JSONValue.object(root).jsonText.utf8)
    }

    static func capture(_ hosted: HostedView, _ name: String) throws {
        let image = UIGraphicsImageRenderer(bounds: hosted.window.bounds).image { _ in
            hosted.window.drawHierarchy(in: hosted.window.bounds, afterScreenUpdates: true)
        }
        Attachment.record(try #require(image.pngData()), named: "\(name).png")
    }
}
}
