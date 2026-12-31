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

    /// #2613 unit choices and #3488 notification identities share one saved state: both survive, a state saved with only
    /// one of them loads, and a new device region changes only the automatic units.
    @Test func unitChoicesAndNotificationIdentitiesShareOneState() throws {
        let seoul = Place(currentPosition: false, disable: false, name: "서울", address: "대한민국 서울특별시",
                          country: "KR", location: Location(lat: 37.567, long: 126.978))
        var state = AppState(places: [.currentPositionPlaceholder, seoul], placeIndex: 1,
                             units: .defaults(region: "CA"), automaticUnitKeys: Set(UnitSettings.keys))
        state.selectUnit("windSpeedUnit", value: "km/h")
        state.restorePushPlaces()
        let slot = state.bindPushSlot(for: 1)
        state.pendingPushDeletes = [7]
        let identities = try #require(state.pushPlaces)
        #expect(slot != nil && identities.count == 2)

        var saved = try AppState(json: state.json)
        #expect(saved == state)
        saved.updateAutomaticUnits(region: "US")
        #expect([saved.units.temperatureUnit, saved.units.windSpeedUnit] == ["F", "km/h"])
        #expect(saved.pushPlaces == identities && saved.pendingPushDeletes == [7])

        // Saved by a build without notification identities, then by one without unit choices.
        let whole = try #require(state.json.objectValue)
        func without(_ keys: Set<String>) -> JSONValue { .object(JSONObject(whole.filter { !keys.contains($0.key) }.map { ($0.key, $0.value) })) }
        let unitsOnly = try AppState(json: without(["pushPlaces", "pendingPushDeletes"]))
        #expect(unitsOnly.pushPlaces == nil && unitsOnly.automaticUnitKeys == state.automaticUnitKeys)
        var identitiesOnly = try AppState(json: without(["automaticUnitKeys"]))
        identitiesOnly.updateAutomaticUnits(region: "US")
        #expect(identitiesOnly.units == state.units && identitiesOnly.pushPlaces == identities)
    }
}
