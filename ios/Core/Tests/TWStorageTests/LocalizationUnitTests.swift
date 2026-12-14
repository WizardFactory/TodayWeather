import Testing
import TWModel
@testable import TWStorage

struct LocalizationUnitTests {
    @Test func approvedCountryDefaults() {
        let international = ["C", "m/s", "hPa", "km", "mm", "airnow"]
        let metric = ["C", "km/h", "hPa", "km", "mm", "airnow"]
        let groups: [([String?], [String])] = [
            (["KR"], ["C", "m/s", "hPa", "km", "mm", "airkorea"]),
            (["US"], ["F", "mph", "inHg", "mi", "in", "airnow"]),
            (["GB"], ["C", "mph", "hPa", "mi", "mm", "airnow"]),
            (["CA", "AU", "NZ", "IE", "DE", "AT", "CH", "FR", "BE", "BR", "PT",
              "ES", "MX", "AR", "CL", "CO", "UY"], metric),
            (["JP", "TW", "CN", "VN", "IT", "NL", nil], international)
        ]
        for (countries, expected) in groups {
            for country in countries {
                let units = UnitSettings.defaults(region: country)
                #expect(UnitSettings.keys.map(units.value) == expected, "country \(country ?? "unknown")")
            }
        }
    }
    @Test func automaticDefaultsAndExplicitSelectionsSurviveStorage() throws {
        var state = AppState(units: .defaults(region: "CA"), automaticUnitKeys: Set(UnitSettings.keys))
        state.selectUnit("windSpeedUnit", value: "km/h")
        state = try AppState(json: state.json)
        state.updateAutomaticUnits(region: "US")
        #expect(state.units.temperatureUnit == "F")
        #expect(state.units.windSpeedUnit == "km/h")
        #expect(state.units.pressureUnit == "inHg")
        #expect(!state.automaticUnitKeys.contains("windSpeedUnit"))

        var upgrade = AppState(units: .defaults(region: "KR"))
        upgrade = try AppState(json: upgrade.json)
        upgrade.updateAutomaticUnits(region: "US")
        #expect(upgrade.units == .defaults(region: "KR"))
    }

}
