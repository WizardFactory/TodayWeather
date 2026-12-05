import Foundation
import Testing
import TWDomain
import TWModel

/// IOS-NUM-01 (#2613 step 2): with the app's number format, the from-yesterday difference keeps its sign and one
/// decimal and uses the locale's separator; without it, the Cordova JavaScript form stays (GoldenCorpusTests).
struct YesterdayDifferenceFormatTests {
    static func text(_ tag: String?) -> YesterdayText {
        YesterdayText(same: "same", than: "%s than yesterday",
                      localization: tag.map { NativeLocale(preferredLanguages: [$0], region: String($0.suffix(2))) })
    }

    static func diff(_ now: Double, _ before: Double, fahrenheit: Bool = false, _ tag: String?) -> String {
        ForecastText.diffTodayYesterday(.number(now), JSONObject([("t1h", .number(before))]), fahrenheit: fahrenheit,
                                        text: text(tag))
    }

    @Test(arguments: [("de-DE", "-2,3"), ("fr-FR", "-2,3"), ("es-ES", "-2,3"), ("pt-BR", "-2,3"),
                      ("en-US", "-2.3"), ("ja-JP", "-2.3"), ("ko-KR", "-2.3"),
                      // IOS-NUM-05: regional dot locales and an unsupported language (international formats).
                      ("es-MX", "-2.3"), ("en-GB", "-2.3"), ("it-IT", "-2.3")])
    func theDifferenceUsesTheLocaleSeparator(_ tag: String, _ expected: String) {
        #expect(Self.diff(3.3, 5.6, tag) == "\(expected) than yesterday")
        let separator = expected.contains(",") ? "," : "."
        #expect(Self.diff(5.6, 3.3, tag) == "+2\(separator)3 than yesterday")
    }

    @Test func wholeDifferencesSameAndFahrenheitKeepTheirForm() {
        #expect(Self.diff(8, 5, "de-DE") == "+3 than yesterday")
        #expect(Self.diff(37, 42, fahrenheit: true, "en-US") == "-5 than yesterday")
        #expect(Self.diff(37.4, 42, fahrenheit: true, "de-DE") == "-5 than yesterday")
        #expect(Self.diff(5.6, 5.6, "de-DE") == "same")
        // IOS-NUM-05: a difference that rounds to -0.0 is the same, with no "-0" or "-0,0".
        #expect(Self.diff(5.0, 5.04, "de-DE") == "same")
        #expect(Self.diff(5.04, 5.0, "de-DE") == "same")
        #expect(Self.diff(5.0, 5.04, "en-US") == "same")
        // A missing value is NaN in the JavaScript arithmetic: no sign, as Cordova writes it.
        #expect(ForecastText.diffTodayYesterday(.string("x"), JSONObject([("t1h", .number(5))]), fahrenheit: false,
                                                text: Self.text("de-DE")) == "NaN than yesterday")
    }

    @Test func withoutALocaleTheJavaScriptFormStays() {
        #expect(Self.diff(3.3, 5.6, nil) == "-2.3 than yesterday")
        #expect(Self.diff(5.6, 3.3, nil) == "+2.3 than yesterday")
        #expect(Self.diff(5.6, 5.6, nil) == "same")
    }
}
