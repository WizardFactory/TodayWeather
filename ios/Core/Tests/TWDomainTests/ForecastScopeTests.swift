import Foundation
import Testing
import TWDomain
import TWModel
import TWResources

/// ForecastScope against the scope of the Cordova ForecastCtrl (Corpus/forecast.json, written by the Cordova code;
/// `ios/tools/corpus/compare_jsc.py` found the file byte-identical under JavaScriptCore): each visit opens a page with
/// its first place and applies the others as swipes; every value the templates read must match after every apply,
/// including the values an apply leaves from an earlier place. Port of the Android `ForecastScopeTest` (IN-08, #2957).
struct ForecastScopeTests {
    @Test func rankedSummaryExpiresAtSeoulMidnight() throws {
        let record = try #require(try JSONValue.parse(#"{"country":"KR","source":"KMA","dayChart":[{"values":[]}],"timeTable":[],"currentWeather":{"summary":"최저 -3도, 최고 6도, 입춘","summaryForDate":"2026-02-04","summaryWeather":"weather","summaryAir":"air"}}"#).objectValue)
        var scope = ForecastScope(type: .mid, metrics: ChartMetrics(bodyWidth: 320, bodyHeight: 600),
                                  fahrenheit: false, photoTheme: false, yesterday: try yesterday("ko"), expandShortChart: false)
        let midnight = try #require(ISO8601DateFormatter().date(from: "2026-02-04T15:00:00Z"))
        scope.apply(record, hasPush: false, now: midnight.addingTimeInterval(-1))
        #expect(scope.summary?.stringValue == "최저 -3도, 최고 6도, 입춘")
        #expect(scope.summaryAir == nil)
        #expect(scope.summaryExpiresAt == midnight)
        scope.apply(record, hasPush: false, now: midnight)
        #expect(scope.summary?.stringValue == "weather")
        #expect(scope.summaryAir?.stringValue == "air")
        scope.apply(record.setting("country", .string("JP")), hasPush: false, now: midnight.addingTimeInterval(-1))
        #expect(scope.summary?.stringValue == "weather")
        scope.apply(record, hasPush: false, now: midnight.addingTimeInterval(-1))
        scope.apply(nil, hasPush: false)
        #expect(scope.summary == nil)
    }

    @Test func visitsMatchForecastCtrl() throws {
        let golden = try Corpus.read("forecast.json")
        let visits = try #require(golden["visits"]?.arrayValue)
        #expect(visits.count == 58)
        for visit in visits {
            let name = "\(s(visit["name"]) ?? "") \(s(visit["type"]) ?? "")"
            let places = visit["places"]?.arrayValue ?? []
            let records = try places.map { try CorpusPlaces.record($0) }
            let units = visit["units"]
            var scope = ForecastScope(
                type: s(visit["type"]) == "mid" ? .mid : .short,
                metrics: ChartMetrics(bodyWidth: double(visit["width"]), bodyHeight: double(visit["height"]), iOS: false),
                fahrenheit: s(units?["temperatureUnit"]) == "F",
                photoTheme: s(visit["theme"]) == "photo",
                yesterday: try yesterday(s(visit["lang"]) == "en" ? "en" : "ko"),
                expandShortChart: visit["expandShortChart"]?.boolValue)
            func hasPush(_ i: Int) -> Bool { places[i]["hasPush"]?.boolValue == true }
            let applied = visit["applied"]?.arrayValue ?? []
            let opened = scope.open(records.first, enabledCount: records.count, hasPush: !records.isEmpty && hasPush(0))
            #expect(opened == !records.isEmpty, "\(name): opened")
            check(applied[0], scope, records, "\(name) #0")
            for i in records.indices.dropFirst() {
                scope.apply(records[i], hasPush: hasPush(i))
                check(applied[i], scope, records, "\(name) #\(i)")
            }
        }
    }

    @Test func helpersMatchTabCtrl() throws {
        let helpers = try #require(try Corpus.read("forecast.json")["helpers"])
        func cases(_ name: String) -> [JSONValue] { helpers[name]?.arrayValue ?? [] }
        func arg(_ c: JSONValue) -> JSONValue? { c["undefinedArg"]?.boolValue == true ? nil : c["args"]?[0] }
        func expected(_ c: JSONValue) -> String? { c["expected"].flatMap { $0.isNull ? nil : s($0) } }
        for c in cases("getDayString") { #expect(ForecastFormat.dayString(arg(c)) == expected(c), "getDayString \(c)") }
        for c in cases("dayToString") { #expect(ForecastFormat.dayName(arg(c), full: false) == expected(c), "dayToString \(c)") }
        for c in cases("dayToFullString") { #expect(ForecastFormat.dayName(arg(c), full: true) == expected(c), "dayToFullString \(c)") }
        for c in cases("convertMMDD") { #expect(jsonDifference(c["expected"], ForecastFormat.mmdd(arg(c)), "") == nil, "convertMMDD \(c)") }
        for c in cases("convertDD") { #expect(jsonDifference(c["expected"], ForecastFormat.dd(arg(c)), "") == nil, "convertDD \(c)") }
        for c in cases("currentAirUnitStr") {
            #expect(ForecastFormat.airUnitKey(arg(c)?.stringValue) == expected(c), "airUnitStr \(c)")
        }
        let pollen = cases("pollen")
        #expect(!pollen.isEmpty)
        for c in pollen {
            let rows = ForecastFormat.pollenRows(arg(c)?.objectValue)
            guard let popup = c["expected"], !popup.isNull else {
                #expect(rows == nil, "pollen \(c)")
                continue
            }
            #expect(s(popup["title"]) == "LOC_POLLEN_RISK")
            #expect(s(popup["okText"]) == "LOC_CLOSE")
            let want = (popup["rows"]?.arrayValue ?? []).map { r in
                PollenRow(labelKey: s(r["labelKey"])!, gradeLabel: Js.display(r["gradeLabel"]), infoKey: s(r["infoKey"])!,
                          adviceKey: s(r["adviceKey"])!)
            }
            #expect(rows == want, "pollen \(c)")
        }
    }

    @Test func resizedPreservesSummaryAcrossMidnightAndIncompleteApply() throws {
        let dailyRows = (3...8).map { #"{"date":"2026-12-0\#($0)"}"# }.joined(separator: ",")
        let timeTable = Array(repeating: #""00""#, count: 24).joined(separator: ",")
        let dayValues = Array(repeating: "{}", count: 8).joined(separator: ",")
        let record = try #require(try JSONValue.parse(#"""
        {
          "country":"KR",
          "source":"KMA",
          "address":"회현동",
          "timeTable":[\#(timeTable)],
          "timeChart":[{},{"displayItemCount":4,"values":[]}],
          "dayChart":[{"displayItemCount":4,"values":[\#(dayValues)]}],
          "currentWeather":{"t1h":12,"summary":"오늘의 요약","summaryForDate":"2026-12-03","summaryWeather":"대체 문구","summaryAir":"미세먼지 좋음","arpltn":{"dataTime":"2026-12-03 23:00"}},
          "airInfoList":[{"last":{"dataTime":"2026-12-03 23:00"},"forecastPubDate":"2026-12-03 23:00","forecastSource":"airkorea","pollutants":{"aqi":{"daily":[\#(dailyRows)]}}}]
        }
        """#).objectValue)
        var scope = ForecastScope(type: .short, metrics: ChartMetrics(bodyWidth: 386, bodyHeight: 678),
                                  fahrenheit: false, photoTheme: false, yesterday: try yesterday("ko"), expandShortChart: false)
        let midnight = try #require(ISO8601DateFormatter().date(from: "2026-12-03T15:00:00Z"))
        let opened = scope.open(nil, enabledCount: 1, hasPush: false)
        #expect(opened)
        scope.apply(record, hasPush: false, now: midnight.addingTimeInterval(-300))
        #expect(scope.summary?.stringValue == "오늘의 요약")
        #expect(scope.summaryAir == nil)
        #expect(scope.summaryExpiresAt == midnight)

        let incomplete = try #require(try JSONValue.parse(#"{"address":"연동","source":"KMA"}"#).objectValue)
        scope.apply(incomplete, hasPush: false, now: midnight.addingTimeInterval(300))
        #expect(scope.summary == nil)
        #expect(scope.summaryAir == nil)
        #expect(scope.summaryExpiresAt == nil)

        let wide = scope.resized(to: ChartMetrics(bodyWidth: 871, bodyHeight: 669))
        let narrow = scope.resized(to: ChartMetrics(bodyWidth: 320, bodyHeight: 678))
        for resized in [wide, narrow] {
            #expect(resized.summary == nil)
            #expect(resized.summaryAir == nil)
            #expect(resized.summaryExpiresAt == nil)
            #expect(resized.timeWidth == resized.metrics.columnWidth * 24)
            #expect(resized.dayWidth == max(resized.metrics.bodyWidth, resized.metrics.columnWidth * 8))
            #expect(resized.chartShortHeight == resized.metrics.hourlyChartHeight(4))
            #expect(resized.chartShortDetailHeight == resized.metrics.detailChartHeight)
        }
        #expect(wide.dailyAqiForecast?.arrayValue?.count == 6)
        #expect(narrow.dailyAqiForecast?.arrayValue?.count == 4)
    }

    @Test func resizedPreservesSourceAndMetricsAfterRepeatedApplies() throws {
        let initialTime = Array(repeating: #""00""#, count: 10).joined(separator: ",")
        let initialDays = Array(repeating: "{}", count: 5).joined(separator: ",")
        let initial = try #require(try JSONValue.parse(#"""
        {"source":"VC","name":"런던","address":"런던","timeTable":[\#(initialTime)],"timeChart":[{},{"displayItemCount":4,"values":[]}],"dayChart":[{"displayItemCount":4,"values":[\#(initialDays)]}],"currentWeather":{"t1h":10}}
        """#).objectValue)
        var scope = ForecastScope(type: .short, metrics: ChartMetrics(bodyWidth: 386, bodyHeight: 678),
                                  fahrenheit: false, photoTheme: false, yesterday: try yesterday("ko"), expandShortChart: false)
        let opened = scope.open(initial, enabledCount: 2, hasPush: false)
        #expect(opened)
        #expect(scope.source?.stringValue == "VC")

        for i in 1...100 {
            let tCount = 24 + (i % 5)
            let dCount = 7 + (i % 3)
            let tItems = Array(repeating: #""00""#, count: tCount).joined(separator: ",")
            let dItems = Array(repeating: "{}", count: dCount).joined(separator: ",")
            let update = try #require(try JSONValue.parse(#"""
            {"name":"장소\#(i)","address":"장소\#(i)","timeTable":[\#(tItems)],"timeChart":[{},{"displayItemCount":4,"values":[]}],"dayChart":[{"displayItemCount":4,"values":[\#(dItems)]}],"currentWeather":{"t1h":\#(10 + i % 10)}}
            """#).objectValue)
            scope.apply(update, hasPush: false)
        }

        let expectedTimes = Double(24 + (100 % 5))
        let expectedDays = Double(7 + (100 % 3))
        for width in [320.0, 386.0, 811.0, 871.0] {
            let resized = scope.resized(to: ChartMetrics(bodyWidth: width, bodyHeight: 678))
            #expect(resized.source?.stringValue == "VC")
            #expect(resized.address?.stringValue == "장소100")
            #expect(resized.metrics.bodyWidth == width)
            #expect(resized.timeWidth == resized.metrics.columnWidth * expectedTimes)
            #expect(resized.dayWidth == max(width, resized.metrics.columnWidth * expectedDays))
        }
    }

    @Test func placeSelectionMatchesWeatherInfo() throws {
        let cases = try #require(try Corpus.read("forecast.json")["cityIndex"]?.arrayValue)
        #expect(cases.count == 28)
        for c in cases {
            let count = int(c["count"])
            let disabled = (0..<count).map { $0 == 0 && c["firstDisabled"]?.boolValue == true }
            let from = int(c["from"])
            let name = "count \(count), first disabled \(disabled[0]), from \(from)"
            #expect(PlaceIndex.enabledCount(disabled) == int(c["enabled"]), "\(name): enabled")
            if from < 0 {
                #expect(PlaceIndex.first(disabled, current: 0) == int(c["first"]), "\(name): first")
            } else {
                #expect(PlaceIndex.next(disabled, current: from) == int(c["next"]), "\(name): next")
                #expect(PlaceIndex.previous(disabled, current: from) == int(c["previous"]), "\(name): previous")
            }
        }
    }

    private func check(_ expected: JSONValue, _ scope: ForecastScope, _ records: [JSONObject], _ name: String) {
        func same(_ key: String, _ actual: JSONValue?) {
            #expect(jsonDifference(expected[key], actual, key) == nil, "\(name): \(key) \(expected[key]?.jsonText ?? "nil") != \(actual?.jsonText ?? "nil")")
        }
        func number(_ key: String, _ actual: Double?) {
            let e = expected[key]?.numberValue?.double
            if let e, let actual {
                #expect(abs(e - actual) < 1e-9, "\(name): \(key) \(e) != \(actual)")
            } else {
                #expect(e == nil && actual == nil, "\(name): \(key) \(String(describing: e)) != \(String(describing: actual))")
            }
        }
        // `<field>Of`: which record's array or object the scope holds (the Kotlin test compares identity); the value
        // must be that record's.
        func of(_ key: String, _ field: String, _ actual: JSONValue?) {
            if let index = expected[key]?.numberValue.map({ Int($0.double) }) {
                #expect(jsonDifference(records[index][field], actual, field) == nil, "\(name): \(key) \(index)")
            } else {
                #expect(actual == nil, "\(name): \(key) nil")
            }
        }
        same("address", scope.address)
        same("currentPosition", scope.currentPosition)
        #expect(expected["hasPush"]?.boolValue == scope.hasPush, "\(name): hasPush")
        same("source", scope.source)
        same("photo", scope.photo)
        #expect(expected["cityCount"]?.numberValue.map { Int($0.double) } == scope.cityCount, "\(name): cityCount")
        number("timeWidth", scope.timeWidth)
        number("dayWidth", scope.dayWidth)
        of("currentWeatherOf", "currentWeather", scope.currentWeather)
        of("timeTableOf", "timeTable", scope.timeTable)
        of("timeChartOf", "timeChart", scope.timeChart)
        of("dayChartOf", "dayChart", scope.dayChart)
        same("hourlyAqiForecast", scope.hourlyAqiForecast.map { .array($0) })
        same("dailyAqiForecast", scope.dailyAqiForecast)
        same("airForecastPubdate", scope.airForecastPubdate)
        same("airForecastSource", scope.airForecastSource)
        #expect(sameText(s(expected["updateTime"]), scope.updateTime), "\(name): updateTime")
        number("chartShortHeight", scope.chartShortHeight)
        number("chartShortDetailHeight", scope.chartShortDetailHeight)
        number("chartMidHeight", scope.chartMidHeight)
        #expect(expected["showDetailWeather"]?.boolValue == scope.showDetailWeather, "\(name): showDetailWeather")
        same("summary", scope.summary)
        #expect(expected["hasSummaryAir"]?.boolValue == (scope.summaryAir != nil), "\(name): hasSummaryAir")
        same("summaryAir", scope.summaryAir)
        #expect(sameText(s(expected["diffTempStr"]), scope.diffTempStr), "\(name): diffTempStr")
        number("headerHeight", scope.metrics.headerHeight)
        number("bigFontSize", scope.metrics.bigFontSize)
        number("bigImageSize", scope.metrics.bigImageSize)
        number("smallImageSize", scope.metrics.iconSize)
        #expect(expected["expand"]?.boolValue == scope.expand, "\(name): expand")
        let cw = scope.currentWeather?.objectValue
        let shown = Js.truthy(scope.currentWeather)
        #expect(sameText(expected["temp"].map(Js.display), shown ? scope.temp(cw?["t1h"]) : nil), "\(name): temp")
        #expect(sameText(expected["feelsLike"].map(Js.display), shown ? scope.temp(cw?["sensorytem"]) : nil), "\(name): feelsLike")
        #expect(expected["showHourlyAqiForecast"]?.boolValue == scope.showHourlyAqiForecast(), "\(name): showHourlyAqiForecast")
        if scope.type == .mid {
            #expect(expected["hasDustForecast"]?.boolValue == scope.hasDustForecast(), "\(name): hasDustForecast")
            let values = scope.dayChart?.arrayValue?.first?.objectValue?["values"]?.arrayValue
            #expect(expected["dailyDetail"]?.arrayValue?.map { $0.boolValue == true } == values?.map { scope.checkDailyDetailWeather($0) },
                    "\(name): dailyDetail")
            let three = expected["threeDays"]
            #expect(three?["pop"]?.boolValue == scope.hasPropertyInThreeDays(["pop"]), "\(name): pop")
            #expect(three?["ultrvGrade"]?.boolValue == scope.hasPropertyInThreeDays(["ultrvGrade"]), "\(name): ultrvGrade")
            #expect(three?["rain"]?.boolValue == scope.hasPropertyInThreeDays(["pty", "rn1", "r06", "s06"]), "\(name): rain")
        }
    }

    /// The imported catalog strings (TWResources), as the app reads them.
    private func yesterday(_ catalog: String) throws -> YesterdayText {
        let bundle = try #require(TWResources.strings(catalog: catalog))
        func get(_ key: String) -> String { bundle.localizedString(forKey: key, value: "<missing>", table: nil) }
        return YesterdayText(same: get("LOC_SAME_AS_YESTERDAY"), than: get("LOC_THAN_YESTERDAY"))
    }
}

/// The places of the corpus visits (forecast.json): what the generator's `cityRecord` builds for each. Port of the
/// Android `CorpusPlaces`.
enum CorpusPlaces {
    static let weatherFields = ["currentWeather", "timeTable", "timeChart", "dayTable", "dayChart", "source", "airInfo",
                                "airInfoList"]

    /// The converted response's truthy weather fields and the place's own fields, with the case's mutations.
    static func record(_ place: JSONValue) throws -> JSONObject {
        let input = try Corpus.read("inputs/\(s(place["fixture"])!).json")
        let converted = try #require(try WeatherConverter.convert(input))
        var fields: [(String, JSONValue)] = []
        for f in weatherFields { if let v = converted[f], Js.truthy(v) { fields.append((f, v)) } }
        let own = place["place"]?.objectValue ?? JSONObject()
        for k in ["name", "address", "country", "location"] { if let v = own[k], !v.isNull { fields.append((k, v)) } }
        fields.append(("currentPosition", .bool(own["currentPosition"]?.boolValue == true)))
        if let photo = own["photo"], !photo.isNull { fields.append(("photo", photo)) }
        var city = JSONValue.object(JSONObject(fields))
        for m in place["mutations"]?.arrayValue ?? [] {
            city = try mutate(city, (m["path"]?.arrayValue ?? [])[...], m)
        }
        return try #require(city.objectValue)
    }

    private static func mutate(_ value: JSONValue, _ path: ArraySlice<JSONValue>, _ m: JSONValue) throws -> JSONValue {
        let key = try #require(path.first)
        let last = path.count == 1
        let delete = s(m["op"]) == "delete"
        switch value {
        case .object(let o):
            let k = try #require(key.stringValue)
            if last && delete { return .object(o.removing(k)) }
            return .object(o.setting(k, last ? try #require(m["value"]) : try mutate(try #require(o[k]), path.dropFirst(), m)))
        case .array(var a):
            let i = int(key)
            if last && delete {
                a.remove(at: i)
            } else {
                a[i] = last ? try #require(m["value"]) : try mutate(a[i], path.dropFirst(), m)
            }
            return .array(a)
        default:
            Issue.record("cannot mutate \(value.jsonText) at \(path)")
            return value
        }
    }
}
