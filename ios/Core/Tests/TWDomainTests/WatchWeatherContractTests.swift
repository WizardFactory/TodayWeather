import Foundation
import Testing
import TWDomain
import TWModel

/// Slice A qualification of the existing v000903 corpus before widget projection.
struct WatchWeatherContractTests {
    private let comparison = YesterdayText(same: "same", than: "%s")

    @Test func domesticDepartureAndMidnight() throws {
        let raw = try Corpus.read("inputs/kma-seoul.json")
        let weather = try #require(try WeatherConverter.convert(raw))
        let current = try #require(weather["currentWeather"]?.objectValue)
        let yesterday = try #require(current["yesterday"]?.objectValue)
        #expect(current["t1h"] == .number(3.3))
        #expect(current["fieldObservations"]?["t1h"]?["key"] == .string("202611080039"))
        #expect(current["dateObj"] == .string("2026.11.08 00:39"))
        #expect(current["date"] == .string("20261107"))
        #expect(current["time"] == .number(24))
        #expect(yesterday["date"] == .string("20261106"))
        #expect(yesterday["time"] == .number(24))
        #expect(yesterday["comparisonAvailable"] == .bool(true))
        #expect(ForecastText.diffTodayYesterday(current["t1h"], yesterday, fahrenheit: false, text: comparison) == "-2.3")
        #expect(current["today"]?["tmn"] == .number(2))
        #expect(current["today"]?["tmx"] == .number(8))
        #expect(raw["units"]?["temperatureUnit"] == .string("C"))
        #expect(raw["timezone"] == nil)
    }

    @Test func overseasDepartureAndPlace() throws {
        let raw = try Corpus.read("inputs/vc-london.json")
        let weather = try #require(try WeatherConverter.convert(raw))
        let current = try #require(weather["currentWeather"]?.objectValue)
        let yesterday = try #require(current["yesterday"]?.objectValue)
        #expect(weather["name"] == .string("런던"))
        #expect(weather["country"] == .string("GB"))
        #expect(weather["location"]?["lat"] == .number(51.51))
        #expect(weather["location"]?["long"] == .number(-0.13))
        #expect(raw["timezone"]?["timezoneId"] == .string("Europe/London"))
        #expect(weather["timezone"] == nil)
        #expect(current["dateObj"] == .string("2026.11.07 15:41"))
        #expect(current["fieldObservations"] == nil)
        #expect(yesterday["dateObj"] == .string("2026.11.06 15:00"))
        #expect(yesterday["comparisonAvailable"] == nil)
        #expect(ForecastText.diffTodayYesterday(current["t1h"], yesterday, fahrenheit: false, text: comparison) == "-1.2")
        #expect(current["today"]?["tmn"] == .number(4.7))
        #expect(current["today"]?["tmx"] == .number(10.3))
    }

    @Test func hourlyRainAndPublicationRemainInRawResponse() throws {
        let domestic = try Corpus.read("inputs/kma-seoul.json")
        let overseas = try Corpus.read("inputs/vc-london.json")
        let domesticRows = try #require(domestic["shortest"]?.arrayValue)
        let overseasRows = try #require(overseas["shortest"]?.arrayValue)
        // The server keeps at most three VC rows; the Seoul KMA capture has five.
        #expect(domesticRows.count == 5)
        #expect(overseasRows.count == 3)
        #expect(Array(domesticRows.prefix(2)).map { $0["dateObj"]?.stringValue } == ["2026.11.08 01:00", "2026.11.08 02:00"])
        #expect(Array(domesticRows.prefix(2)).map { $0["pop"] } == [.number(0), .number(20)])
        #expect(domesticRows.first?["pubDate"] == .string("202611072300"))
        #expect(domesticRows.first?["precProb"] == nil)
        #expect(overseasRows.first?["dateObj"] == .string("2026.11.07 16:00"))
        #expect(overseasRows.first?["precProb"] == .number(3))
        #expect(overseasRows.first?["pop"] == nil)
        #expect(overseasRows.first?["pubDate"] == nil)
        #expect(overseas["pubDate"]?["VC"] == .string("2026-11-07T15:41:38.000Z"))
        // The server coerces a missing VC precipitation probability to 0, so this zero cannot prove a present 0%.
        let newYorkRows = try #require(try Corpus.read("inputs/vc-newyork.json")["shortest"]?.arrayValue)
        #expect(newYorkRows.map { $0["precProb"] } == [.number(0), .number(0), .number(0)])
        for raw in [domestic, overseas] {
            let weather = try #require(try WeatherConverter.convert(raw))
            // Documents the current lossy WeatherConverter projection, not a requirement for Watch slice C.
            #expect(weather["shortest"] == nil)
            #expect(weather["pubDate"] == nil)
        }
    }

    @Test func airTimeAndPollutantsSurviveConversion() throws {
        let domestic = try #require(try WeatherConverter.convert(Corpus.read("inputs/kma-seoul.json")))
        let koreanAir = try #require(domestic["airInfoList"]?.arrayValue?.first)
        let koreanLast = try #require(koreanAir["last"])
        #expect(koreanAir["source"] == .string("airkorea"))
        #expect(koreanLast["stationName"] == .string("중구"))
        #expect(koreanLast["dataTime"] == .string("2026-11-08 00:00"))
        #expect(koreanLast["date"] == .string("2026-11-07T15:00:00.000Z"))
        #expect(koreanLast["pm25Value"] == .number(12))
        #expect(koreanLast["pm10Value"] == .number(24))
        // Per-pollutant KST series: observed rows have `val` and no `pubDate`, missing hours only `date`, forecasts
        // carry `pubDate`.
        for code in ["pm25", "pm10"] {
            let hourly = try #require(koreanAir["pollutants"]?[code]?["hourly"]?.arrayValue)
            let observed = hourly.filter { $0["val"] != nil && $0["pubDate"] == nil }
            #expect(observed.last?["date"] == .string("2026-11-08 00:00"))
            #expect(hourly.contains { $0["date"] != nil && $0["val"] == nil && $0["pubDate"] == nil })
            #expect(hourly.contains { $0["val"] != nil && $0["pubDate"] != nil })
        }

        let raw = try Corpus.read("inputs/vc-london.json")
        let overseas = try #require(try WeatherConverter.convert(raw))
        let last = try #require(overseas["airInfo"]?["last"])
        #expect(last["source"] == .string("google"))
        #expect(last["stationName"] == nil)
        #expect(last["dataTime"] == .string("2026-11-07 15:00"))
        #expect(last["date"] == nil)
        #expect(last["pm25Grade"] == .number(3))
        #expect(last["pm10Grade"] == .number(2))
        let standard = try #require(AirQuality.standard(raw["units"]?["airUnit"]?.stringValue))
        #expect(standard.grades.map(\.str) == ["LOC_GOOD", "LOC_MODERATE", "LOC_UNHEALTHY", "LOC_VERY_UNHEALTHY"])
        #expect(AirQuality.codeUnit("pm25") == "㎍/㎥")
        #expect(AirQuality.codeUnit("pm10") == "㎍/㎥")
    }

    @Test func missingMetadataAndSentinelsAreStillVisibleToTheCaller() throws {
        let noAir = try #require(try Corpus.read("conversion/kma-no-air.json")["input"])
        let withoutAir = try #require(try WeatherConverter.convert(noAir))
        // The station list is dropped while the separate current reading stays.
        #expect(withoutAir["airInfoList"] == nil)
        #expect(withoutAir["currentWeather"]?["arpltn"]?["stationName"] == .string("한강대로"))
        let sentinels = try #require(try Corpus.read("conversion/kma-sentinels.json")["input"])
        let unfiltered = try #require(try WeatherConverter.convert(sentinels))
        #expect(unfiltered["currentWeather"]?["t1h"] == .number(-50))
        #expect(unfiltered["timeTable"]?.arrayValue?.contains(where: { $0["pop"] == .number(-1) }) == true)
        let noCycle = try #require(try Corpus.read("conversion/vc-no-pubdate.json")["input"])
        let withoutCycle = try #require(try WeatherConverter.convert(noCycle))
        #expect(noCycle["pubDate"] == nil)
        #expect(withoutCycle["currentWeather"]?["t1h"] == .number(9.7))
        // Current converter behavior: `source` is omitted without `pubDate.VC`; not a requirement for Watch slice C.
        #expect(withoutCycle["source"] == nil)
    }

    @Test func requestUsesV000903AndCapturedImperialUnits() throws {
        let raw = try Corpus.read("inputs/kma-seoul-imperial.json")
        let keys = ["temperatureUnit", "windSpeedUnit", "pressureUnit", "distanceUnit", "precipitationUnit", "airUnit"]
        let units = try keys.map { key in (key, try #require(raw["units"]?[key]?.stringValue)) }
        let request = try #require(WeatherRequests.url(base: "https://weather.example", lat: 37.56, long: 126.98,
                                                        address: nil, units: units).flatMap(WeatherRequests.requestURL))
        #expect(request.absoluteString == "https://weather.example/weather/v000903/coord/37.56,126.98?temperatureUnit=F&windSpeedUnit=mph&pressureUnit=inHg&distanceUnit=mi&precipitationUnit=in&airUnit=airnow&airForecastSource=kaq")
        let weather = try #require(try WeatherConverter.convert(raw))
        let current = try #require(weather["currentWeather"]?.objectValue)
        #expect(current["t1h"] == .number(37))
        #expect(ForecastText.diffTodayYesterday(current["t1h"], current["yesterday"]?.objectValue,
                                                fahrenheit: true, text: comparison) == "-5")
    }
}
