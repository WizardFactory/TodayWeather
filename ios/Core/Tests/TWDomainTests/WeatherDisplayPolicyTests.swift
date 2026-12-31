import Testing
import TWDomain
import TWModel

@MainActor
struct WeatherDisplayPolicyTests {
    @Test func weatherDisplayUsesTheExistingConsentAndSchema() {
        let sdk = FakeAnalyticsSdk()
        let analytics = UsageAnalytics(sdk: sdk, records: MemoryRecords(), trafficType: "development", region: "DE")
        analytics.start()
        #expect(!analytics.track("weather_display", [:]))
        #expect(sdk.events.isEmpty)
        analytics.setCollectionEnabled(true)
        #expect(analytics.track("weather_display", [:]))
        #expect(analytics.track("weather_display", ["city": .text("fixture"), "traffic_type": .text("other")]))
        #expect(sdk.events.map(\.name) == ["weather_display", "weather_display"])
        for event in sdk.events {
            #expect(event.params.map { $0.0 } == ["measurement_version", "traffic_type"])
        }
        analytics.setCollectionEnabled(false)
        #expect(!analytics.track("weather_display", [:]))
        #expect(sdk.events.count == 2)
    }

    @Test(arguments: [ForecastType.short, .mid], ["C", "F"])
    func missingTemperatureDependsOnTheAppliedSource(type: ForecastType, unit: String) throws {
        let input = try #require(try Corpus.read("conversion/kma-sentinels.json")["input"])
        let withChart = try #require(try WeatherConverter.convert(input))
        #expect(withChart["currentWeather"]?["t1h"] == .number(-50))

        func record(t1h: String = "-999", t3h: String = "-999", tmn: String = "-999", tmx: String = "-999") throws -> JSONObject {
            try #require(try JSONValue.parse(#"""
            {
                "source":"KMA","currentWeather":{"t1h":\#(t1h)},"timeTable":[{}],
                "timeChart":[{},{"values":[{},{"value":{"t3h":\#(t3h)}}]}],
                "dayChart":[{"values":[{"tmn":\#(tmn),"tmx":\#(tmx)}]}]
            }
            """#).objectValue)
        }

        var scope = ForecastScope(type: type, metrics: ChartMetrics(bodyWidth: 320, bodyHeight: 600),
                                  fahrenheit: unit == "F", photoTheme: false, yesterday: YesterdayText(same: "", than: ""), expandShortChart: false)
        let units = PageUnits(temperature: unit, windSpeed: nil, pressure: nil, distance: nil, precipitation: nil, air: nil)
        func checkReading(_ city: JSONObject, _ expected: Bool, _ label: String) {
            let previous = scope.scrolls
            scope.apply(city, hasPush: false)
            #expect(scope.scrolls == previous + 1)
            let page = ForecastPage(scope: scope, units: units, texts: ChartTexts([:]))
            #expect(page.showChart)
            #expect(scope.hasUsableWeather(showChart: page.showChart) == expected, "\(label)")
        }

        checkReading(withChart, true, "valid chart with missing current")
        checkReading(try record(t1h: "0"), true, "zero")
        checkReading(try record(t1h: "\"NaN\""), false, "non-finite")
        for value in ["-50", "\"-50\""] {
            func checkSource(_ field: String, _ city: JSONObject) {
                checkReading(city, false, "KMA \(field) \(value)")
                checkReading(city.removing("source"), true, "absent source after KMA \(field) \(value)")
                checkReading(city.setting("source", .string("VC")), true, "VC \(field) \(value)")
            }
            checkSource("t1h", try record(t1h: value))
            if type == .short {
                checkSource("t3h", try record(t3h: value))
            } else {
                checkSource("tmn", try record(tmn: value, tmx: "0"))
                checkSource("tmx", try record(tmn: "-55", tmx: value))
            }
        }
    }

    @Test func dailyChartNeedsACompleteTemperaturePair() throws {
        var scope = ForecastScope(type: .mid, metrics: ChartMetrics(bodyWidth: 320, bodyHeight: 600),
                                  fahrenheit: false, photoTheme: false, yesterday: YesterdayText(same: "", than: ""), expandShortChart: false)
        for (rows, expected) in [(#"[{"tmn":0,"tmx":5}]"#, true), ("[]", false),
                                 (#"[{"tmn":1}]"#, false), (#"[{"tmn":1,"tmx":-999}]"#, false)] {
            let record = try #require(try JSONValue.parse(#"{"dayChart":[{"values":\#(rows)}],"timeTable":[],"currentWeather":{"t1h":-999}}"#).objectValue)
            let previous = scope.scrolls
            scope.apply(record, hasPush: false)
            #expect(scope.scrolls == previous + 1)
            #expect(scope.hasUsableWeather(showChart: true) == expected)
            #expect(!scope.hasUsableWeather(showChart: false))
        }
    }

    @Test func chartOnlyDisplayRequiresAVisibleChart() throws {
        let record = try #require(try JSONValue.parse(#"{"dayChart":[{"values":[]}],"timeTable":[],"timeChart":[{},{"values":[{},{"value":{"t3h":2}}]}],"currentWeather":{"t1h":-999}}"#).objectValue)
        var scope = ForecastScope(type: .short, metrics: ChartMetrics(bodyWidth: 320, bodyHeight: 600),
                                  fahrenheit: false, photoTheme: false, yesterday: YesterdayText(same: "", than: ""), expandShortChart: false)
        let units = PageUnits(temperature: "C", windSpeed: nil, pressure: nil, distance: nil, precipitation: nil, air: nil)
        func usable(_ scope: ForecastScope) -> Bool {
            let page = ForecastPage(scope: scope, units: units, texts: ChartTexts([:]))
            return scope.hasUsableWeather(showChart: page.showChart)
        }
        scope.apply(record, hasPush: false)
        #expect(scope.scrolls == 1)
        #expect(!usable(scope))
        scope.apply(record.setting("timeTable", .array([.object(JSONObject())])), hasPush: false)
        #expect(usable(scope))
        scope.apply(record.setting("currentWeather", .object(JSONObject([("t1h", .number(0))]))), hasPush: false)
        #expect(usable(scope))
    }
}
