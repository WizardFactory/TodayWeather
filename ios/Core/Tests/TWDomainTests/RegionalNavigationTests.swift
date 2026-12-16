import Foundation
import Testing
import TWDomain
import TWModel

struct RegionalNavigationTests {
    @Test func allMapRegionsResolveAndTomorrowUsesTheKoreanCalendar() throws {
        #expect(Nationwide.weatherCities.count == 15)
        #expect(Nationwide.airCities.count == 17)
        for label in Nationwide.weatherCities {
            #expect(RegionalNavigation.weatherTarget(region: label.name, view: .daily) != nil)
        }
        for label in Nationwide.airCities {
            for code in Nationwide.airTypes {
                #expect(RegionalNavigation.airTarget(region: label.name, code: code) != nil)
            }
        }
        #expect(RegionalNavigation.airTarget(region: "충남", code: "pm2.5")
                == .coordinate(lat: 36.6012, lon: 126.6608, name: "홍성", view: .air, pollutant: "pm25"))
        #expect(RegionalNavigation.airTarget(region: "경남", code: "o3")
                == .coordinate(lat: 35.2280, lon: 128.6811, name: "창원", view: .air, pollutant: "o3"))
        #expect(RegionalNavigation.airTarget(region: "세종", code: "co")
                == .coordinate(lat: 36.4800, lon: 127.2890, name: "세종", view: .air, pollutant: "co"))
        let parser = ISO8601DateFormatter()
        let before = try #require(parser.date(from: "2026-12-16T14:59:59Z"))
        let after = try #require(parser.date(from: "2026-12-16T15:00:00Z"))
        #expect(RegionalNavigation.tomorrow(at: before) == "20261217")
        #expect(RegionalNavigation.tomorrow(at: after) == "20261218")
        #expect(RegionalNavigation.forecastDate(JSONObject([("date", "20261216"), ("time", .number(24))])) == "20261217")
    }

    @Test func selectedMetricSurvivesPartialAirAndRecovery() {
        func record(_ pm25: JSONValue) -> JSONObject {
            JSONObject([("name", "대구"), ("airInfoList", .array([.object(JSONObject([
                ("last", .object(JSONObject([("pm25Value", pm25), ("pm10Value", .number(40)), ("pm25Grade", .number(1)),
                                            ("pm25Str", "Good"), ("pm25ActionGuide", "Synthetic advice")]))),
                ("pollutants", .object(JSONObject()))
            ]))]))])
        }
        var scope = AirScope(metrics: ChartMetrics(bodyWidth: 393, bodyHeight: 852), airUnit: "airkorea")
        scope.open(record(.number(19)), code: "pm25", enabledCount: 1, hasPush: false, retainMetric: true)
        scope.applyEvent(record(.null), enabledCount: 1, hasPush: false)
        #expect(scope.aqiCode == "pm25")
        #expect(scope.airCodeValue == .string("-"))
        #expect(scope.airCodeGrade == nil)
        #expect(scope.airCodeActionGuide == nil)
        scope.applyEvent(record(.number(20)), enabledCount: 1, hasPush: false)
        #expect(scope.airCodeValue == .number(20))
        scope.setCode("pm10")
        scope.applyEvent(record(.number(21)), enabledCount: 1, hasPush: false)
        #expect(scope.aqiCode == "pm10")
        #expect(scope.airCodeValue == .number(40))
    }
}
