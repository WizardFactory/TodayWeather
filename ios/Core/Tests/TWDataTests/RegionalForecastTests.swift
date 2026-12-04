import Foundation
import Testing
import TWDomain
import TWModel
import TWStorage
@testable import TWData

struct RegionalForecastTests {
    private static let now = Date(timeIntervalSince1970: 1_767_268_800)

    @Test func FC_3_FC_9_detailsAreCurrentAndUseCanonicalWeatherValues() throws {
        let response = try JSONValue.parse(Data("""
        {"thisTime":[{},{}],"daily":[],"hourly":[],"hourlyDetails":[
          {"at":"2026-01-01T13:00:00.000Z","wbgtC":25.0,"windGustMps":10.8}
        ]}
        """.utf8))
        let converted = try #require(try WeatherConverter.convert(response))
        let empty = JSONObject()
        let record = WeatherRepository.merge(empty, converted)
        let forecast = RegionalForecast(record: record, country: "JP", units: .defaults(region: "US"),
                                        timeZoneId: "Asia/Tokyo", now: Self.now)
        #expect(forecast.policy.tier1Keys == [.wbgtHeat, .windGust])
        #expect(forecast.policy.pills == [.weather, .wind, .feels])
        let replacement = WeatherRepository.merge(record, empty)
        #expect(replacement["hourlyDetails"] == nil)
    }

    @Test func SC_7_FC_4_uvWindowUsesViewedCityDaylight() throws {
        let record = try json("""
        {"currentWeather":{"today":{"sunrise":"2026.01.01 05:45","sunset":"2026.01.01 20:05"}},
         "hourlyDetails":[
          {"at":"2026-01-01T02:00:00.000Z","uvIndex":4},
          {"at":"2026-01-01T03:00:00.000Z","uvIndex":6}
         ]}
        """)
        let forecast = RegionalForecast(record: record, country: "AU", units: .defaults(region: "US"),
            timeZoneId: "Australia/Sydney", now: try #require(RegionalForecast.instant("2026-01-01T01:00:00Z")))
        #expect(forecast.policy.tier1Keys == [.uv])
        #expect(forecast.policy.uvWindow?.peak == 6)
        #expect(forecast.policy.uvWindow?.endMs == 1_767_240_000_000)
        let after = RegionalForecast(record: record, country: "AU", units: .defaults(region: "US"),
            timeZoneId: "Australia/Sydney", now: try #require(RegionalForecast.instant("2026-01-01T11:00:00Z")))
        #expect(after.policy.tier1Keys.isEmpty)
    }

    @Test func PL_1_PL_2_PL_4_sourceControlsDateScaleAndExpiry() throws {
        let now = try #require(RegionalForecast.instant("2026-04-14T22:30:00Z"))
        let cams = CoordinatePollenForecast(source: "cams_europe", attribution: "CAMS · CC BY 4.0", region: "DE",
            days: [.object(try json(#"{"dateLocal":"2026-04-15","hours":24,"plants":[{"code":"BIRCH","concentration":142.5}]}"#))],
            validUntil: now.addingTimeInterval(3600), timeZone: "Europe/Berlin", unit: "grains/m3",
            aggregation: "daily-max", referenceTime: "2026-04-14T00:00:00Z")
        let google = CoordinatePollenForecast(attribution: "Google Maps", region: "DE",
            days: [.object(try json(#"{"dateUtc":"2026-04-14","plants":[{"code":"BIRCH","index":4,"inSeason":true}]}"#))],
            validUntil: now.addingTimeInterval(3600))
        func forecast(_ pollen: CoordinatePollenForecast, at: Date, country: String = "DE") -> RegionalForecast {
            RegionalForecast(record: JSONObject(), country: country, units: .defaults(region: nil),
                             timeZoneId: "Europe/Berlin", now: at, pollen: pollen)
        }
        let local = try #require(forecast(cams, at: now).policy.coordinatePollen)
        #expect(local.dateBasis == "local" && local.date == "2026-04-15" && local.plants.first?.concentration == 142.5)
        #expect(local.plants.first?.index == nil && local.aggregation == "daily-max" && local.attribution.contains("CC BY 4.0"))
        let utc = try #require(forecast(google, at: now).policy.coordinatePollen)
        #expect(utc.dateBasis == "utc" && utc.date == "2026-04-14" && utc.plants.first?.index == 4)
        #expect(utc.plants.first?.concentration == nil && utc.plants.first?.inSeason == true)
        #expect(forecast(cams, at: cams.validUntil).policy.coordinatePollen == nil)
        #expect(forecast(cams, at: now, country: "CO").policy.coordinatePollen == nil)
    }

    @Test func PL_3_domesticPollenDoesNotDependOnForecastFlags() throws {
        let record = try json(#"{"currentWeather":{"pollenPine":2,"pollenOak":0}}"#)
        let forecast = RegionalForecast(record: record, country: "KR", units: .defaults(region: "KR"), timeZoneId: nil, now: Self.now)
        #expect(forecast.policy.kmaGrades == [0, 2])
        #expect(forecast.policy.tier1Keys == [.pollen])
        #expect(forecast.policy.coordinatePollen == nil)
    }

    private func json(_ text: String) throws -> JSONObject {
        try #require(try JSONValue.parse(Data(text.utf8)).objectValue)
    }
}
