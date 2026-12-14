import CoreText
import Foundation
import Testing
import TWResources

/// NATIVE-L10N-DE-01 (#2613): the German tab and section titles say what they show, and the card titles that use them
/// stay on one line on the narrowest phone (iPhone SE, 375 pt) and in a 320 pt window at the largest text the fit tests
/// cover (`xxxLarge`, body 17 → 23 pt). A card title is 15 pt (`WeatherMetrics.cardTitle`) within the card's 5 pt side
/// paddings, measured with the system font as the app's `CssLine.width` measures it.
struct GermanWordingTests {
    static let titles = [
        // The Locations tab is Favoriten, its short label Orte (#3395; AK, 2026-12-09).
        "LOC_SAVED_LOCATIONS": "Favoriten",
        "LOC_SAVED_LOCATIONS_SHORT": "Orte",
        "LOC_DETAIL_WEATHER": "Wetterdetails",
        "LOC_HOURLY_AQI_FORECAST": "Luftqualität stündlich",
        "LOC_DAILY_AQI_FORECAST": "Luftqualität täglich",
    ]

    @Test func theGermanTitlesSayWhatTheyShow() throws {
        let de = try #require(TWResources.strings(catalog: "de"))
        for (key, value) in Self.titles {
            #expect(de.localizedString(forKey: key, value: "<missing>", table: nil) == value, "\(key)")
        }
    }

    @Test(arguments: [375.0, 320.0])
    func cardTitlesKeepOneLineWithTheLargestText(window: Double) throws {
        let de = try #require(TWResources.strings(catalog: "de"))
        func text(_ key: String) -> String { de.localizedString(forKey: key, value: "<missing>", table: nil) }
        // ForecastPage's hourly air title and AirPage's chart title carry " (beta)"; the daily air and detail titles are
        // the catalog texts.
        let titles = [text("LOC_HOURLY_AQI_FORECAST") + " (beta)", text("LOC_DAILY_AQI_FORECAST"), text("LOC_DETAIL_WEATHER")]
        let font = try #require(CTFontCreateUIFontForLanguage(.system, 15 * 23 / 17, nil))
        for title in titles {
            let line = CTLineCreateWithAttributedString(NSAttributedString(string: title, attributes: [
                NSAttributedString.Key(kCTFontAttributeName as String): font]))
            let width = CTLineGetTypographicBounds(line, nil, nil, nil)
            #expect(width <= window - 2 * 5, "\(title): \(width) pt in a \(window) pt window")
        }
    }
}
