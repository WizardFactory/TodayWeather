import Foundation
import Testing
import TWDomain
import TWModel

struct HourlyDetailsTests {
    private func fixture() throws -> JSONValue {
        let repo = (0..<5).reduce(URL(fileURLWithPath: #filePath)) { url, _ in url.deletingLastPathComponent() }
        let url = repo.appendingPathComponent("server/test/offline/fixtures/overseas-hourly-evidence.json")
        return try JSONValue.parse(Data(contentsOf: url))
    }

    private func convert(_ payload: JSONValue?) throws -> PlaceWeather {
        let payload = try #require(payload)
        return PlaceWeather(json: try #require(try WeatherConverter.convert(payload)))
    }

    @Test func convertsSupplementalForecastWithoutChangingTheChart() throws {
        let payload = try JSONValue.parse(Data(#"""
        {"daily":[],"hourly":[],"thisTime":[{},{}],"pubDate":{"VC":{}},"hourlyDetails":[
          {"at":"2026-09-23T08:00:00.000Z","uvIndex":0,"windGustMps":8,"wbgtC":-3}
        ]}
        """#.utf8))
        let input = try #require(payload.objectValue)
        let weather = PlaceWeather(json: try #require(try WeatherConverter.convert(payload)))
        let detail = try #require(weather.hourlyDetails.first)
        #expect(detail.at == "2026-09-23T08:00:00.000Z")
        #expect(detail.uvIndex == 0)
        #expect(detail.windGustMps == 8)
        #expect(detail.wbgtC == -3)
        #expect(detail.severeRisk == nil)
        let legacy = try #require(try WeatherConverter.convert(.object(input.removing("hourlyDetails"))))
        #expect(weather.timeTable == PlaceWeather(json: legacy).timeTable)
        #expect(PlaceWeather(json: legacy).hourlyDetails.isEmpty)
    }

    @Test func readsSharedHourlyEvidenceAlongsideTheLegacyCharts() throws {
        let fixtures = try fixture()
        let legacy = try convert(fixtures["legacy"])
        #expect(legacy.hourlyDetails.isEmpty)
        #expect(legacy.dayTable.count == 3)
        for name in ["default", "qualified", "mixedInvalid", "fractionalOffset"] {
            let input = try #require(fixtures[name]?.objectValue)
            let hourly = try #require(input["hourly"]?.arrayValue)
            let history = Array(repeating: JSONValue.object(JSONObject()), count: 8)
            let chartInput = input.setting("hourly", .array(history + hourly))
            let weather = try convert(.object(chartInput))
            let baseline = try convert(.object(chartInput.removing("hourlyDetails")))
            #expect(baseline.timeTable.count == 2)
            for key in ["timeTable", "timeChart", "dayChart"] {
                #expect(weather.raw(key) == baseline.raw(key))
            }
        }
        let qualified = try convert(fixtures["qualified"])
        #expect(qualified.raw("hourlyDetails") == fixtures["qualified"]?["hourlyDetails"])
        #expect(qualified.hourlyDetails.prefix(2).map(\.at) ==
                ["2026-11-01T05:00:00.000Z", "2026-11-01T06:00:00.000Z"])
        let wet = try #require(qualified.hourlyDetails.first)
        #expect(wet.temperatureC == 0)
        #expect(wet.feelsLikeC == -10)
        #expect(wet.precipAmountMm == 3.175)
        #expect(wet.precipProbabilityPct == 35)
        #expect(wet.precipFrom == "2026-11-01T04:00:00.000Z")
        #expect(wet.precipUntil == wet.at)
        let dry = try #require(qualified.hourlyDetails.dropFirst(2).first)
        #expect(dry.temperatureC == nil)
        #expect(dry.precipAmountMm == 0)
        #expect(dry.precipProbabilityPct == 0)
        let standard = try convert(fixtures["default"])
        #expect(standard.hourlyDetails.count == 6)
        #expect(standard.hourlyDetails.allSatisfy { !$0.has("precipProbabilityPct") })
        let fractional = try convert(fixtures["fractionalOffset"])
        #expect(fractional.raw("hourlyDetails") == fixtures["fractionalOffset"]?["hourlyDetails"])
        #expect(fractional.hourlyDetails.first?.at == "2026-11-01T04:15:00.000Z")
    }

    @Test func rejectsMalformedMeasurementsAndBoundsIndependently() throws {
        let fixtures = try fixture()
        let mixed = try convert(fixtures["mixedInvalid"])
        let expectedMixed = try JSONValue.parse(#"""
        [
          {"at":"2026-11-01T05:00:00.000Z","temperatureC":0,"feelsLikeC":-10},
          {"at":"2026-11-01T06:00:00.000Z","temperatureC":-17.77777777777778},
          {"at":"2026-11-01T07:00:00.000Z","precipAmountMm":0,"precipFrom":"2026-11-01T06:00:00.000Z",
           "precipUntil":"2026-11-01T07:00:00.000Z"},
          {"at":"2026-11-01T08:00:00.000Z","temperatureC":10},
          {"at":"2026-11-01T10:00:00.000Z","uvIndex":0}
        ]
        """#)
        #expect(mixed.raw("hourlyDetails") == expectedMixed)

        let input = try #require(fixtures["legacy"]?.objectValue)
        let details = try JSONValue.parse(#"""
        [
          {"at":"2026-11-01T05:00:00.000Z","temperatureC":false,"feelsLikeC":true,"precipAmountMm":true,
           "precipProbabilityPct":false,"precipFrom":"2026-11-01T04:00:00.000Z","precipUntil":"2026-11-01T05:00:00.000Z",
           "uvIndex":0,"windGustMps":8,"wbgtC":-3,"solarRadiationWm2":5,"solarEnergyMjm2":0,"severeRisk":100,"futureMetric":42},
          {"at":"2026-11-01T05:00:00.000Z","precipAmountMm":-1,"precipProbabilityPct":100,
           "precipFrom":"2026-11-01T04:00:00.000Z","precipUntil":"2026-11-01T05:00:00.000Z"},
          {"at":"2026-11-01T05:00:00.000Z","temperatureC":0,"precipAmountMm":2,
           "precipFrom":"2026-11-01T05:00:00.000Z","precipUntil":"2026-11-01T06:00:00.000Z"},
          {"at":"2026-11-01T05:00:00.000Z","precipFrom":"2026-11-01T04:00:00.000Z","precipUntil":"2026-11-01T05:00:00.000Z"},
          {"at":"2026-02-30T05:00:00.000Z","temperatureC":5},
          {"at":"2026-11-01T08:00:00Z","precipAmountMm":1,
           "precipFrom":"2026-11-01T07:00:00Z","precipUntil":"2026-11-01T08:00:00.000Z"},
          {"at":"2026-11-01T09:00:00.999Z","precipAmountMm":2,
           "precipFrom":"2026-11-01T08:00:00.999Z","precipUntil":"2026-11-01T09:00:00.999Z"}
        ]
        """#)
        let weather = try convert(.object(input.setting("hourlyDetails", details)))
        let expected = try JSONValue.parse(#"""
        [
          {"at":"2026-11-01T05:00:00.000Z","uvIndex":0,"windGustMps":8,"wbgtC":-3,
           "solarRadiationWm2":5,"solarEnergyMjm2":0,"severeRisk":100},
          {"at":"2026-11-01T05:00:00.000Z","precipProbabilityPct":100,
           "precipFrom":"2026-11-01T04:00:00.000Z","precipUntil":"2026-11-01T05:00:00.000Z"},
          {"at":"2026-11-01T05:00:00.000Z","temperatureC":0},
          {"at":"2026-11-01T08:00:00Z","precipAmountMm":1,
           "precipFrom":"2026-11-01T07:00:00Z","precipUntil":"2026-11-01T08:00:00.000Z"},
          {"at":"2026-11-01T09:00:00.999Z","precipAmountMm":2,
           "precipFrom":"2026-11-01T08:00:00.999Z","precipUntil":"2026-11-01T09:00:00.999Z"}
        ]
        """#)
        #expect(weather.raw("hourlyDetails") == expected)
    }
}
