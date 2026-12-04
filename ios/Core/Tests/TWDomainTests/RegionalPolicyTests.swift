import Foundation
import Testing
import TWDomain
import TWModel

struct RegionalPolicyTests {
    private static let repo = (0..<5).reduce(URL(fileURLWithPath: #filePath)) { url, _ in url.deletingLastPathComponent() }

    private func fixture() throws -> JSONValue {
        try JSONValue.parse(Data(contentsOf: Self.repo.appendingPathComponent("specs/regional-ux-2613.golden.json")))
    }

    private func decode<T: Decodable>(_ type: T.Type, _ json: JSONValue?) throws -> T {
        try JSONDecoder().decode(type, from: Data(try #require(json).jsonText.utf8))
    }

    @Test func rawRegionParity() throws {
        for row in try #require(fixture()["regions"]?.arrayValue) {
            let tags = try decode([String].self, row["tags"])
            #expect(AppLanguage.detectRegion(tags) == row["expected"]?.stringValue, Comment(rawValue: row["id"]!.stringValue!))
        }
        #expect(!AnalyticsRegion.collectsByDefault(region: AppLanguage.detectRegion(["ja"])))
        #expect(AnalyticsRegion.collectsByDefault(region: AppLanguage.detectRegion(["ko-KR"])))
    }

    @Test func shellAndLinksParity() throws {
        let golden = try fixture()
        let managed = try decode([String].self, golden["managedRegions"])
        #expect(RegionalPolicy.managedRegions == managed)
        for (country, expected) in try #require(golden["portals"]?.objectValue) {
            #expect(RegionalPolicy.officialWarningPortal(country) == expected.stringValue)
        }
        #expect(RegionalPolicy.officialWarningPortal("SG") == nil)
        for row in try #require(golden["shell"]?.arrayValue) {
            let id = Comment(rawValue: row["id"]!.stringValue!)
            let country = row["country"]?.stringValue
            let shell = ShellCapabilities(region: row["region"]?.stringValue)
            let links = shell.officialWarningLinks(country: country, activeWarning: row["activeWarning"]?.boolValue == true)
            let expectedTabs = try tabs(row["tabs"])
            let expectedMenu = try decode([String].self, row["menu"])
            let expectedOptions = try decode([String].self, row["options"])
            let expectedTab = try tabs(.array([row["resolved"]!])).first
            #expect(shell.hasAirTab == row["hasAirTab"]?.boolValue, id)
            #expect(shell.visibleTabs == expectedTabs, id)
            #expect(shell.visibleMenuRows(country: country) == expectedMenu, id)
            #expect(shell.startupOptions.compactMap { ["0": "hourly", "1": "daily", "2": "locations", "3": "air"][$0] }
                    == expectedOptions, id)
            let stored = ["hourly": "0", "daily": "1", "locations": "2", "air": "3"][row["stored"]?.stringValue ?? ""]
            #expect(shell.resolveStartupTab(stored) == expectedTab, id)
            #expect(links.side == row["side"]?.stringValue, id)
            #expect(links.footer == row["footer"]?.stringValue, id)
        }
        for row in try #require(golden["wind"]?.arrayValue) {
            #expect(RegionalPolicy.nullschoolUrl(lat: row["lat"]?.numberValue?.double, lon: row["lon"]?.numberValue?.double)
                    == row["expected"]?.stringValue, Comment(rawValue: row["id"]!.stringValue!))
        }
    }

    private func tabs(_ json: JSONValue?) throws -> [ShellTab] {
        let tabs: [String: ShellTab] = ["locations": .search, "hourly": .forecast, "daily": .dailyforecast, "air": .air]
        return try decode([String].self, json).map { try #require(tabs[$0]) }
    }

    @Test func forecastParity() throws {
        let golden = try fixture()
        for (country, value) in try #require(golden["profiles"]?.objectValue) {
            let expected = try decode([String].self, value)
            #expect(ViewedCityProfile(country: country == "DEFAULT" ? nil : country).priority.map(\.rawValue) == expected, "\(country)")
        }
        for row in try #require(golden["forecasts"]?.arrayValue) {
            let id = row["id"]!.stringValue!
            let input = try decode(RegionalForecastInput.self, row)
            let expectedKeys = try decode([String].self, row["keys"])
            let expectedPills = try decode([String].self, row["pills"])
            let expectedWindow = try row["uvWindow"].map { try decode(UVWindow.self, $0) }
            let country = try #require(row["country"]?.stringValue)
            for viewedCountry in country == "*" ? RegionalPolicy.managedRegions : [country] {
                let result = ViewedCityProfile(country: viewedCountry).evaluate(input)
                let comment = Comment(rawValue: "\(id), \(viewedCountry)")
                #expect(result.tier1Keys.map(\.rawValue) == expectedKeys, comment)
                #expect(result.pills.map(\.rawValue) == expectedPills, comment)
                #expect(result.windKind?.rawValue == row["windKind"]?.stringValue, comment)
                #expect(result.uvWindow == expectedWindow, comment)
            }
        }
    }

    @Test func pollenParity() throws {
        let golden = try fixture()
        let retrievedAt = try #require(golden["pollenRetrievedAtMs"]?.numberValue?.double)
        for row in try #require(golden["pollen"]?.arrayValue) {
            let id = Comment(rawValue: row["id"]!.stringValue!)
            let nowMs = retrievedAt + (try #require(row["ageMs"]?.numberValue?.double))
            let pollen = PollenContext(available: row["available"]?.boolValue == true, payload: row["payload"],
                                       todayLocal: try #require(row["todayLocal"]?.stringValue), todayUtc: try #require(row["todayUtc"]?.stringValue))
            let grades = try decode([Double].self, row["kmaGrades"])
            let result = ViewedCityProfile(country: row["country"]?.stringValue)
                .evaluate(RegionalForecastInput(nowMs: nowMs, kmaGrades: grades), pollen: pollen)
            let expectedPollen = try decode(RegionalPollen?.self, row["expected"])
            let expectedKeys = try decode([String].self, row["keys"])
            let expectedPills = try decode([String].self, row["pills"])
            #expect(result.coordinatePollen == expectedPollen, id)
            #expect(result.kmaGrades == grades, id)
            #expect(result.tier1Keys.map(\.rawValue) == expectedKeys, id)
            #expect(result.pills.map(\.rawValue) == expectedPills, id)
        }
    }
}
