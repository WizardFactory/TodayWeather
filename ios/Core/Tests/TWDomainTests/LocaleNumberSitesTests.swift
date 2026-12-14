import Foundation
import Testing
import TWDomain
import TWModel
import TWResources

/// IOS-NUM-03/04 (#2613 step 2): with the app's number format, the numbers of the Forecast and Air tabs that the
/// earlier rounds left as the response wrote them use the locale's decimal separator, keep their digits, and change
/// nothing else. Each page is compared with the same page built without a number format (the Cordova form, which the
/// reference tests keep), with "." swapped for the locale's separator.
struct LocaleNumberSitesTests {
    static let units = PageUnits(temperature: "C", windSpeed: "m/s", pressure: "hPa", distance: "km", precipitation: "mm",
                                 air: "airkorea")

    /// Locales with a comma, the dot locales among the seven, the regional dot locales (es-MX, en-GB) and an unsupported
    /// language (it-IT), which falls back to English with international formats.
    static let tags: [(String, String)] = [("de-DE", ","), ("fr-FR", ","), ("es-ES", ","), ("pt-BR", ","),
                                           ("en-US", "."), ("ja-JP", "."), ("ko-KR", "."),
                                           ("es-MX", "."), ("en-GB", "."), ("it-IT", ".")]

    static func locale(_ tag: String) -> NativeLocale {
        NativeLocale(preferredLanguages: [tag], region: String(tag.suffix(2)))
    }

    /// The imported catalog of `tag`'s language, with English, then the key, as fallbacks; `formatted` adds the number
    /// format of `tag`.
    static func texts(_ tag: String, formatted: Bool) -> ChartTexts {
        let code = locale(tag).language
        let bundles = [TWResources.strings(catalog: code), TWResources.strings(catalog: "en")].compactMap { $0 }
        var strings: [String: String] = [:]
        for key in AirPage.keys + ForecastPage.keys + ChartTexts.keys {
            for b in bundles {
                let v = b.localizedString(forKey: key, value: "\u{1}", table: nil)
                if v != "\u{1}" { strings[key] = v; break }
            }
        }
        return ChartTexts(strings, localization: formatted ? locale(tag) : nil)
    }

    static func swap(_ texts: [String], _ separator: String) -> [String] {
        texts.map { $0.replacingOccurrences(of: ".", with: separator) }
    }

    /// 회현동 with fractional values where the fixture has whole ones: feels like 1.5˚, UV 2.5 today, and humidity 63.5%,
    /// precipitation chance 12.5% and UV 2.5 in today's daily row. The pollutants are the fixture's (CO 0.6 ppm, which
    /// Cordova writes "0.600").
    static func seoul() throws -> JSONObject {
        var city = try ForecastPageTests.city("kma-seoul")
        var cw = try #require(city["currentWeather"]?.objectValue)
        cw["sensorytem"] = .number(1.5)
        var today = try #require(cw["today"]?.objectValue)
        today["ultrv"] = .number(2.5)
        cw["today"] = .object(today)
        city["currentWeather"] = .object(cw)
        var charts = try #require(city["dayChart"]?.arrayValue)
        var first = try #require(charts.first?.objectValue)
        var values = try #require(first["values"]?.arrayValue)
        let index = try #require(values.firstIndex { Js.number($0.objectValue?["fromToday"]) == 0 })
        var day = try #require(values[index].objectValue)
        for (k, v) in [("reh", 63.5), ("pop", 12.5), ("ultrv", 2.5)] { day[k] = .number(v) }
        values[index] = .object(day)
        first["values"] = .array(values)
        charts[0] = .object(first)
        city["dayChart"] = .array(charts)
        return city
    }

    static func page(_ type: ForecastType, _ city: JSONObject, _ texts: ChartTexts) -> ForecastPage {
        var scope = ForecastScope(type: type, metrics: ChartMetrics(bodyWidth: 393, bodyHeight: 852), fahrenheit: false,
                                  photoTheme: false, yesterday: YesterdayText(same: "", than: "%s"), expandShortChart: false)
        scope.open(city, enabledCount: 1, hasPush: false)
        return ForecastPage(scope: scope, units: units, texts: texts)
    }

    /// The feels-like and UV rows of the current weather, the graded pollutant rows of the current air, and the
    /// humidity, precipitation chance and UV rows of the daily details.
    static func forecastValues(_ city: JSONObject, _ texts: ChartTexts) throws -> [String] {
        let short = page(.short, city, texts)
        let weather = try #require(short.detailWeather).filter { ["feels_like.png", "ultrv.png"].contains($0.image.name) }
        let air = try #require(short.detailAir).filter { $0.color != nil }
        let days = try #require(page(.mid, city, texts).dayDetails).flatMap(\.rows).filter {
            $0.image.name.hasPrefix("humidity_") || ["umbrella.png", "ultrv.png"].contains($0.image.name)
        }
        #expect(weather.count == 2 && air.count >= 6 && days.count == 9)
        return weather.map { $0.text.map(\.text).joined() } + air.map { $0.text.map(\.text).joined() }
            + days.map { $0.value.map(\.text).joined() }
    }

    @Test(arguments: Self.tags)
    func forecastValuesUseTheLocaleSeparator(_ tag: String, _ separator: String) throws {
        let city = try Self.seoul()
        let plain = try Self.forecastValues(city, Self.texts(tag, formatted: false))
        #expect(plain.contains { $0.contains("1.5˚") } && plain.contains { $0.contains("(2.5)") })
        #expect(plain.contains { $0.contains("0.600ppm") } && plain.contains { $0.contains("63.5%") })
        let formatted = try Self.forecastValues(city, Self.texts(tag, formatted: true))
        #expect(formatted == Self.swap(plain, separator), "\(tag): \(formatted)")
    }

    /// The Air tab for ozone (gauge bounds ~ 0.03, the value 0.013 and the stations' values), its pollutant cells (CO
    /// 0.4) and the main box's temperature (3.3˚).
    static func airValues(_ texts: ChartTexts) throws -> [String] {
        let page = AirPage(scope: try AirPageTests.scope("kma-seoul-o3"), texts: texts)
        let main = try #require(page.main)
        let detail = try #require(page.detail)
        let stations = try #require(page.stations)
        return page.gauge.bands.map(\.bound) + [page.gauge.label] + detail.map(\.text) + stations.map(\.text)
            + [main.value, main.weather.text]
    }

    @Test(arguments: Self.tags)
    func airValuesUseTheLocaleSeparator(_ tag: String, _ separator: String) throws {
        let plain = try Self.airValues(Self.texts(tag, formatted: false))
        #expect(plain.contains("~ 0.03") && plain.contains("0.013") && plain.contains("0.4") && plain.last?.hasSuffix(" 3.3") == true, "\(plain)")
        let formatted = try Self.airValues(Self.texts(tag, formatted: true))
        #expect(formatted == Self.swap(plain, separator), "\(tag): \(formatted)")
    }
}
