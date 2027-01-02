import Foundation
import Testing
import TWDomain
import TWModel
import TWStorage
@testable import TWData

struct RegionalForecastTests {
    private static let now = Date(timeIntervalSince1970: 1_767_268_800)

    @Test func historicalChartRowsRemainAvailableToTheReadingWithoutReplacingForecastHours() throws {
        let record = try json(#"""
        {"timeTable":[{"date":"20261213","time":6,"t3h":2.7},{"date":"20261214","time":6,"t3h":6}],
         "timeChart":[{"name":"yesterday","values":[{"value":{"date":"20261212","time":6,"t3h":0.4}},
                       {"value":{"date":"20261213","time":6,"t3h":99}}]}]}
        """#)
        let forecast = RegionalForecast(record: record, country: "KR", units: .defaults(region: "KR"),
            timeZoneId: nil, now: try #require(RegionalForecast.instant("2026-12-14T06:00:00+09:00")))
        #expect(forecast.hours.compactMap(\.sample.tempC) == [2.7, 6])
        #expect(forecast.readingHours.compactMap(\.sample.tempC) == [0.4, 2.7, 6])
    }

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

    @Test func stationHourlyObservationAloneEnablesAirPresentation() throws {
        let record = try json("""
        {"airInfo":{"stationName":"Jongno","source":"airkorea","attribution":"AirKorea",
          "last":{"dataTime":"2026-01-01 21:00"},
          "pollutants":{
            "aqi":{"hourly":[{"date":"2026-01-01 21:00","val":47},
              {"date":"2026-01-01 21:00","pubDate":"2026-01-01 17:00","val":89}]},
            "o3":{"hourly":[{"date":"2026-01-01 21:00","val":0.041}]}
          }}}
        """)
        let forecast = RegionalForecast(record: record, country: "KR", units: .defaults(region: "KR"),
                                        timeZoneId: nil, now: Self.now)
        #expect(forecast.hasAir)
        #expect(forecast.policy.pills.contains(.airPollen))
        let station = try #require(forecast.stationAir)
        let observed = try #require(station.observed.first)
        let modeled = try #require(station.modeled.first)
        #expect(station.measurement.stationName == "Jongno")
        #expect(station.measurement.str("source") == "airkorea")
        #expect(station.measurement.str("attribution") == "AirKorea")
        #expect(station.measurementKind == .station)
        #expect(station.observedAt == Self.now && observed.at == modeled.at)
        #expect(observed.readings == ["aqi": 47, "o3": 0.041])
        #expect(modeled.readings == ["aqi": 89])
        #expect(observed.publishedAt == nil && modeled.publishedAt == Self.now.addingTimeInterval(-14400))
    }

    @Test func explicitStationEvidenceFollowsRawIndexAndLastPoint() throws {
        let record = try json(#"""
        {"source":"KMA","airInfoList":[{},{"last":{"stationName":"Selected","dataTime":"2027-01-02 20:00",
          "aqiGrade":2,"pm25Value":-1},"pollutants":{"pm25":{"hourly":[
          {"date":"2027-01-02 20:17:23.250","pubDate":"2027-01-02 20:00","val":0}]}}},
          {"last":{"stationName":"Other","dataTime":"2027-01-02 20:00","pm10Value":11}}]}
        """#)
        let point = try #require(RegionalForecast.instant("2027-01-02T11:17:23.250Z"))
        func forecast(_ offset: TimeInterval) -> RegionalForecast {
            RegionalForecast(record: record, country: "KR", units: .defaults(region: "KR"),
                             timeZoneId: nil, now: point.addingTimeInterval(offset))
        }
        #expect(forecast(0).stationAir(at: 0) == nil)
        #expect(forecast(0).stationAir(at: 1)?.measurement.stationName == "Selected")
        #expect(forecast(-0.001).hasStationAir(for: "pm25", sourceIndex: 1))
        #expect(forecast(0).hasStationAir(for: "pm25", sourceIndex: 1))
        #expect(!forecast(0.001).hasStationAir(for: "pm25", sourceIndex: 1))
        #expect(!forecast(0).hasStationAir(for: "pm25", sourceIndex: 2))
        #expect(!forecast(0).hasStationAir(for: "aqi", sourceIndex: 1))
        #expect(forecast(0).hasStationAir(for: "aqi", sourceIndex: 1, displaysGrade: true))
        #expect(forecast(0).nextStationAirBoundary == point.addingTimeInterval(0.001))
    }

    @Test func kmaPreciseAreasRequireFreshDomesticWeather() throws {
        let record = try json("""
        {"currentWeather":{"specialInfo":[
          {"weather":3,"weatherStr":"호우","level":1,"levelStr":"경보","locationName":"제주도산지"},
          {"weather":3,"weatherStr":"호우","level":0,"levelStr":"주의보","locationName":"서귀포시동부"}
        ],"special":"Legacy fallback"}}
        """)
        func forecast(_ country: String?, _ fresh: Bool) -> RegionalForecast {
            RegionalForecast(record: record, country: country, units: .defaults(region: "KR"),
                             timeZoneId: nil, now: Self.now, includeDomesticWarnings: fresh)
        }
        let korea = forecast("KR", true)
        #expect(korea.policy.tier1Keys == [.warning])
        #expect(korea.domesticWarnings.map(\.title) == ["호우경보", "호우주의보"])
        #expect(korea.domesticWarnings.compactMap(\.area) == ["제주도산지", "서귀포시동부"])
        #expect(!forecast("KR", false).hasWarning)
        #expect(!forecast("FR", true).hasWarning)
        #expect(!forecast(nil, true).hasWarning)
    }

    @Test func warningLevelsMatchOfficialProviderLabels() {
        #expect(RegionalForecast.WarningLevel("rojo") == .red)
        #expect(RegionalForecast.WarningLevel("naranja") == .orange)
        #expect(RegionalForecast.WarningLevel("amarillo") == .yellow)
        #expect(RegionalForecast.WarningLevel("Rouge") == .red)
        #expect(RegionalForecast.WarningLevel(" Orange ") == .orange)
        #expect(RegionalForecast.WarningLevel("Jaune") == .yellow)
        #expect(RegionalForecast.WarningLevel("Vert") == .green)
        #expect(RegionalForecast.WarningLevel("unknown") == .unknown)
    }

    @Test func wbgtUsesTheNext24HourPeakAndWebRiskBoundaries() throws {
        let record = try json("""
        {"hourlyDetails":[
          {"at":"2026-01-01T11:00:00Z","wbgtC":35},
          {"at":"2026-01-01T13:00:00Z","wbgtC":25},
          {"at":"2026-01-02T11:00:00Z","wbgtC":28},
          {"at":"2026-01-02T13:00:00Z","wbgtC":36}
        ]}
        """)
        let forecast = RegionalForecast(record: record, country: "JP", units: .defaults(region: "JP"),
                                        timeZoneId: "Asia/Tokyo", now: Self.now)
        #expect(forecast.peakWBGT == 28)
        #expect(RegionalForecast.WBGTRisk(24.99) == nil)
        #expect(RegionalForecast.WBGTRisk(25) == .warning)
        #expect(RegionalForecast.WBGTRisk(27.99) == .warning)
        #expect(RegionalForecast.WBGTRisk(28) == .severeWarning)
        #expect(RegionalForecast.WBGTRisk(30.99) == .severeWarning)
        #expect(RegionalForecast.WBGTRisk(31) == .danger)
    }

    @Test func coordinateForecastUsesCanonicalConcentrationUnits() throws {
        let row = try json("""
        {"at":"2026-01-01T13:00:00Z","indexes":{"owm":4},
         "pollutants":{"pm25":36,"pm10":49,"o3":0.041,"no2":0.012,"so2":0.003,"co":0.2}}
        """)
        let air = CoordinateAirForecast(source: "openweather", attribution: "OpenWeather",
            validUntil: Self.now.addingTimeInterval(7200), timeZoneId: nil, rows: [.object(row)])
        let forecast = RegionalForecast(record: JSONObject(), country: "JP", units: .defaults(region: "JP"),
                                        timeZoneId: nil, now: Self.now, air: air)
        #expect(forecast.stationAir == nil)
        let hour = try #require(forecast.airHours.first)
        let readings = RegionalForecast.airReadings(indexes: hour.indexes, pollutants: hour.pollutants)
        #expect(readings.first { $0.0 == "O₃" }?.1 == 0.041)
        #expect(readings.filter { ["O₃", "NO₂", "SO₂", "CO"].contains($0.0) }.map { $0.2 } == Array(repeating: "ppm", count: 4))
        #expect(readings.filter { ["PM2.5", "PM10"].contains($0.0) }.map { $0.2 } == Array(repeating: "µg/m³", count: 2))
    }

    @Test func airWithoutAStationPreservesModelValuesAndProvenance() throws {
        let response = try JSONValue.parse(Data("""
        {"air":[],"daily":[],"hourly":[],"thisTime":[{},
          {"arpltn":{"source":"openweather","dataTime":"2026-01-01 11:00",
                     "attribution":{"name":"OpenWeather"},"o3Value":0.041,"pm25Value":12}}]}
        """.utf8))
        let record = try #require(try WeatherConverter.convert(response))
        func forecast(_ record: JSONObject) -> RegionalForecast {
            RegionalForecast(record: record, country: "MX", units: .defaults(region: "US"),
                             timeZoneId: "America/Mexico_City", now: Self.now)
        }
        #expect(forecast(record).weather.airStations.isEmpty)
        let model = try #require(forecast(record).stationAir)
        #expect(model.measurementKind == .modeled)
        #expect(model.measurementSource == "OpenWeather")
        #expect(RegionalForecast.airValues(model.measurement) == ["o3": 0.041, "pm25": 12])
        #expect(model.observed.isEmpty)
        let wrapped = record.setting("airInfo", .object(try json(#"{"source":"openweather","last":{"pm25Value":12}}"#)))
        #expect(forecast(wrapped).stationAir?.measurementKind == .modeled)
        let unattributed = try json(#"{"currentWeather":{"arpltn":{"pm25Value":12}}}"#)
        #expect(forecast(unattributed).stationAir?.measurementKind == .unspecified)
    }

    @Test func airForecastBoundaryMovesWithRowsThenUsesPayloadExpiry() throws {
        let first = Self.now.addingTimeInterval(3600), second = Self.now.addingTimeInterval(7200)
        let expiry = Self.now.addingTimeInterval(10800)
        let rows = try [
            json(#"{"at":"2026-01-01T14:00:00Z","pollutants":{"pm25":25}}"#),
            json(#"{"at":"2026-01-01T13:00:00Z","pollutants":{"pm25":12}}"#)
        ].map(JSONValue.object)
        func forecast(_ now: Date, expiry: Date = expiry) -> RegionalForecast {
            let air = CoordinateAirForecast(source: "openweather", attribution: "OpenWeather",
                                            validUntil: expiry, timeZoneId: nil, rows: rows)
            return RegionalForecast(record: JSONObject(), country: "JP", units: .defaults(region: "JP"),
                                    timeZoneId: nil, now: now, air: air)
        }
        #expect(forecast(Self.now).nextAirBoundary == first)
        #expect(forecast(first).airHours.map(\.at) == [second])
        #expect(forecast(first).nextAirBoundary == second)
        #expect(!forecast(second).hasAir)
        #expect(forecast(second).nextAirBoundary == expiry)
        #expect(forecast(expiry).nextAirBoundary == nil)
        #expect(forecast(Self.now, expiry: Self.now.addingTimeInterval(1800)).nextAirBoundary == Self.now.addingTimeInterval(1800))
    }

    private func json(_ text: String) throws -> JSONObject {
        try #require(try JSONValue.parse(Data(text.utf8)).objectValue)
    }
}
