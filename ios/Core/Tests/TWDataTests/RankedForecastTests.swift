import Foundation
import Testing
import TWData
import TWDomain
import TWModel
import TWStorage

/// Mirrors Android's fixtures from the #3467 baseline and seasonal server scenarios.
struct RankedForecastTests {
    private struct Fact {
        let text: String
        let kind: RankedForecastKind
        let key: String
        var action: PageAction? {
            switch key {
            case "air:pm25": .airInfo("aqi")
            case "warning:snow", "warning:wind": .warnings
            default: nil
            }
        }
    }

    private let range = Fact(text: "최고 9℃, 최저 3℃", kind: .range, key: "range")
    private let quiet = Fact(text: "어제보다 -1℃, 흐림", kind: .comparison, key: "comparison")
    private let uv = Fact(text: "예상 최고 자외선 매우 높음", kind: .uv, key: "uv")
    private let units = UnitSettings.defaults(region: "KR")
    private let pageUnits = PageUnits(temperature: "C", windSpeed: "m/s", pressure: "hPa", distance: "km",
                                      precipitation: "mm", air: "airkorea")
    private let shareTexts = ShareMessage.Texts(current: "현재", highest: "최고", lowest: "최저", app: "오늘날씨")

    @Test func nationwideWireRows() throws {
        let coords = [
            (37.564, 126.980), (37.879, 127.732), (37.749, 128.878), (36.347, 127.387), (36.642, 127.489),
            (35.824, 127.148), (35.157, 126.853), (35.869, 128.604), (35.177, 129.077), (33.496, 126.533),
            (37.453, 126.707), (34.809, 126.394), (34.757, 127.664), (36.565, 128.732), (35.535, 129.314),
        ]
        let template = try template()
        var count = 0
        for (city, coord) in zip(Nationwide.weatherCities, coords) {
            let place = Place(currentPosition: false, disable: false, name: city.name, address: "대한민국 \(city.name)",
                              location: Location(lat: coord.0, long: coord.1))
            for month in ["04", "07", "10", "12"] {
                for time in ["02:00", "08:00", "13:00", "17:15", "21:00"] {
                    let day = "2026\(month)15"
                    let now = try instant("2026-\(month)-15T\(time):00+09:00")
                    try check(template, place, day, now, [time == "13:00" ? uv : quiet, range])
                    try check(template, place, day, now, seasonal(month, daytime: time == "13:00"))
                    count += 1
                }
            }
        }
        #expect(count == 300)
    }

    private func seasonal(_ month: String, daytime: Bool) -> [Fact] {
        func fact(_ text: String, _ kind: RankedForecastKind, _ key: String) -> Fact {
            Fact(text: text, kind: kind, key: key)
        }
        switch month {
        case "04": return [fact("초미세먼지 나쁨", .air, "air:pm25"), fact("최고 21℃, 최저 13℃", .range, "range")]
        case "07":
            let thermal = fact("불쾌지수 매우 높음", .thermal, "temperature-risk:dspls")
            return daytime ? [uv, thermal] : [thermal, fact("최고 33℃, 최저 26℃", .range, "range")]
        case "10": return [fact("일교차 15℃", .range, "swing"), fact("최고 22℃, 최저 7℃", .range, "range")]
        default: return [fact("초미세먼지 매우나쁨", .air, "air:pm25"), fact("체감온도 -12℃", .thermal, "temperature-risk:feels")]
        }
    }

    @Test func shortBoundariesAndLocalHazards() throws {
        let template = try template()
        let scenarios: [(String, Location, String, Double, [Fact])] = [
            ("수원시", Location(lat: 37.263, long: 127.029), "2026-04-15T14:59:30+09:00", 30,
             [Fact(text: "15시부터 비", kind: .weather, key: "rain:start-202604151500"), range]),
            ("강릉시", Location(lat: 37.749, long: 128.878), "2026-12-15T08:00:00+09:00", 60,
             [Fact(text: "강릉시 대설경보", kind: .warning, key: "warning:snow"),
              Fact(text: "초미세먼지 매우나쁨", kind: .air, key: "air:pm25")]),
            ("제주시", Location(lat: 33.496, long: 126.533), "2026-07-15T17:15:00+09:00", 120,
             [Fact(text: "바람강함", kind: .weather, key: "wind"), range]),
            ("포항시", Location(lat: 36.019, long: 129.343), "2026-04-15T15:59:30+09:00", 30,
             [Fact(text: "예상 최고 자외선 위험", kind: .uv, key: "uv"), range]),
            ("포항시", Location(lat: 36.019, long: 129.343), "2026-04-15T08:59:30+09:00", 30, [quiet, range]),
            ("수원시", Location(lat: 37.263, long: 127.029), "2026-04-15T23:59:30+09:00", 30, [quiet, range]),
            ("제주시", Location(lat: 33.496, long: 126.533), "2026-07-15T13:00:00+09:00", 60,
             [Fact(text: "초미세먼지 나쁨", kind: .air, key: "air:pm25"),
              Fact(text: "제주시 강풍경보", kind: .warning, key: "warning:wind")]),
        ]
        for (name, location, time, seconds, facts) in scenarios {
            let day = String(time.prefix(10)).replacingOccurrences(of: "-", with: "")
            let place = Place(currentPosition: false, disable: false, name: name, address: "대한민국 \(name)", location: location)
            try check(template, place, day, instant(time), facts, seconds: seconds)
        }
    }

    @Test func invalidRowsFallBackAndDistantStartsDoNotSchedule() throws {
        let start = try instant("2026-04-15T23:59:30+09:00")
        let now = start.timeIntervalSince1970
        let template = try template()
        let original = try #require(template["current"]?.objectValue)
        let current = adding([quiet, range], to: original, day: "20260415", start: now, end: now + 60)
        let meta = try #require(current["summary2ndMeta"]?.objectValue)
        func record(_ current: JSONObject) throws -> JSONObject {
            try bound(template, current, seoul, at: start)
        }
        let city = try record(current)
        #expect(RankedForecast.select(city, now: start.addingTimeInterval(-1)).changesAt == start)
        #expect(RankedForecast.select(city, now: start.addingTimeInterval(-1)).rows.isEmpty)
        #expect(RankedForecast.select(city, now: start).changesAt == start.addingTimeInterval(30))
        #expect(RankedForecast.select(city, now: start.addingTimeInterval(30)).rows.isEmpty)
        let far = adding([quiet], to: original, day: "20260415", start: 9_007_199_254_740_390, end: 9_007_199_254_740_990)
        let distant = RankedForecast.select(try record(far), now: start)
        #expect(distant.rows.isEmpty && distant.changesAt == nil)

        for malformed in [
            current.removing("summary1st"), current.removing("summary1stMeta"),
            current.setting("summary1st", "  "), current.setting("summary1st", 12),
            current.setting("summary1stMeta", .object(meta.setting("kind", "url"))),
            current.setting("summary1stMeta", .object(meta.setting("validFrom", .number(now + 0.5)))),
            current.setting("summary1stMeta", .object(meta.setting("validFrom", .string(String(now))))),
            current.setting("summary1stMeta", .object(meta.setting("expiresAt", .number(now + 601)))),
            current.setting("summary1stMeta", .object(meta.setting("expiresAt", .number(now)))),
        ] {
            let invalid = try record(malformed)
            #expect(RankedForecast.select(invalid, now: start).rows.isEmpty)
            #expect(ShareMessage.build(invalid, texts: shareTexts, now: start)?.contains(range.text) == false)
        }
        for second in [
            current.removing("summary2nd"), current.removing("summary2ndMeta"),
            current.setting("summary2ndMeta", .object(meta.setting("id", " "))),
            current.setting("summary2ndMeta", .object(meta.setting("validFrom", .number(now + 1)))),
            current.setting("summary2ndMeta", .object(meta.setting("expiresAt", .number(now + 59)))),
            current.setting("summary2ndMeta", .object(meta.setting("id", "kr:20260415:comparison"))),
            current.setting("summary2nd", .string(quiet.text)),
        ] {
            #expect(RankedForecast.select(try record(second), now: start).rows.map(\.text) == [quiet.text])
        }
    }

    private func check(_ template: JSONObject, _ place: Place, _ day: String, _ now: Date,
                       _ facts: [Fact], seconds: Double = 600) throws {
        let original = try #require(template["current"]?.objectValue)
        let start = now.timeIntervalSince1970
        let current = adding(facts, to: original, day: day, start: start, end: start + seconds)
        let city = try bound(template, current, place, at: now)
        let legacy = try bound(template, original, place, at: now)
        let expectedText = facts.map(\.text)
        for (type, view) in [(ForecastType.short, WeatherView.hourly), (.mid, .daily)] {
            var scope = ForecastScope(type: type, metrics: ChartMetrics(bodyWidth: 393, bodyHeight: 852),
                                      fahrenheit: false, photoTheme: false,
                                      yesterday: YesterdayText(same: "", than: ""), expandShortChart: false)
            scope.apply(city, hasPush: false, now: now)
            let hero = try #require(ForecastPage(scope: scope, units: pageUnits, texts: ChartTexts([:])).hero)
            #expect(hero.rankedRows.map(\.text) == expectedText)
            #expect(hero.rankedRows.map(\.action) == facts.map(\.action))
            #expect(hero.summaryAir == nil)
            let message = try #require(ShareMessage.build(city, texts: shareTexts, view: view, now: now))
            let lines = message.components(separatedBy: "\n")
            #expect(lines.first == place.name)
            #expect(lines.filter { expectedText.contains($0) } == expectedText)
            #expect(lines[2].contains("˚, ") == !facts.contains { $0.kind == .range })
            #expect(message.contains("view=daily") == (view == .daily))
            let expired = now.addingTimeInterval(seconds)
            scope.refreshSummary(city, now: expired)
            #expect(scope.rankedRows.isEmpty && scope.summary?.stringValue == "기존 날씨")
            #expect(ShareMessage.build(city, texts: shareTexts, view: view, now: expired)
                    == ShareMessage.build(legacy, texts: shareTexts, view: view, now: expired))
        }
        let air = ShareMessage.build(city, texts: shareTexts, view: .air, pollutant: "pm10", now: now)
        #expect(air == ShareMessage.build(legacy, texts: shareTexts, view: .air, pollutant: "pm10", now: now))
        #expect(air?.contains("기존 공기") == true && air?.contains("pollutant=pm10") == true)
    }

    private func template() throws -> JSONObject {
        let body = try #require(try JSONValue.parse(WeatherFixtures.body("kma-seoul")).objectValue)
        let current = try #require(body["current"]?.objectValue)
        return body.setting("current", .object(current.setting("summaryWeather", "기존 날씨").setting("summaryAir", "기존 공기")))
    }

    private func adding(_ facts: [Fact], to current: JSONObject, day: String, start: Double, end: Double) -> JSONObject {
        var current = current.setting("date", .string(day))
        for (key, fact) in zip(["summary1st", "summary2nd"], facts) {
            current[key] = .string(fact.text)
            current[key + "Meta"] = .object(JSONObject([
                ("kind", .string(fact.kind.rawValue)), ("id", .string("kr:\(day):\(fact.key)")),
                ("validFrom", .number(start)), ("expiresAt", .number(end)),
            ]))
        }
        return current
    }

    private func bound(_ template: JSONObject, _ current: JSONObject, _ place: Place, at now: Date) throws -> JSONObject {
        let body = template.setting("current", .object(current))
        let parsed = try JSONValue.parse(Data(JSONValue.object(body).jsonText.utf8))
        let converted = try #require(try WeatherConverter.convert(parsed))
        let request = WeatherRepository.summaryRequest(place, units, "ko")
        let entry = WeatherEntry(weather: WeatherRepository.merge(nil, converted), loadedAt: now, summaryRequest: request)
        return cityRecord(place, entry, summaryRequest: request)
    }

    private func instant(_ text: String) throws -> Date {
        try #require(ISO8601DateFormatter().date(from: text))
    }
}
