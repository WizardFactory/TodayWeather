import Foundation
import Testing
import TWDomain

struct NativeLocaleTests {
    @Test(arguments: [
        ("fr-CA", "fr", "CA", "fr-CA", "0,5"),
        ("es-MX", "es", "MX", "es-MX", "0.5"),
        ("es-ES", "es", "ES", "es-ES", "0,5"),
        ("en-US", "en", "US", "en-US", "0.5"),
        ("en-GB", "en", "GB", "en-GB", "0.5"),
        ("pt-BR", "pt", "BR", "pt-BR", "0,5"),
        ("it-CH", "en", "CH", "en-CH", "0.5"),
        ("zh-TW", "en", "", "en", "0.5"),
        ("zh-CN", "en", "", "en", "0.5")
    ])
    func resolution(_ tag: String, _ language: String, _ region: String, _ header: String, _ decimal: String) {
        let locale = NativeLocale(preferredLanguages: [tag])
        #expect(locale.language == language)
        #expect(locale.region ?? "" == region)
        #expect(locale.acceptLanguage == header)
        #expect(locale.number(0.5, maximumFractionDigits: 1) == decimal)
    }

    @Test func explicitRegionWinsAndCityTimeZoneIsIndependent() {
        let local = NativeLocale(preferredLanguages: ["en-US"], region: "GB")
        #expect(local.acceptLanguage == "en-GB")
        let unsupported = NativeLocale(preferredLanguages: ["fr-CA"], region: "TW")
        #expect(unsupported.language == "fr")
        #expect(unsupported.region == nil)
        #expect(unsupported.usesInternationalFormats)
        let at = Date(timeIntervalSince1970: 0)
        let tokyo = TimeZone(identifier: "Asia/Tokyo")!
        #expect(unsupported.timestamp(at, zone: tokyo, style: .dateTime) == "1970-01-01 09:00")
        let vancouver = TimeZone(identifier: "America/Vancouver")!
        #expect(unsupported.timestamp(at, zone: vancouver, style: .dateTime) == "1969-12-31 16:00")
    }
}
