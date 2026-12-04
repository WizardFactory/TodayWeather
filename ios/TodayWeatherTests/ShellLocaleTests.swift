import Testing
import TWDomain
@testable import TodayWeather

struct ShellLocaleTests {
    @Test(arguments: [
        (["ko-KR", "en-US"], "KR" as String?, "ko-KR"),
        (["de-AT"], "AT", "de-DE"),
        (["ja-JP"], "JP", "ja"),
        (["en-KR"], "KR", "en-US"),
        (["ja"], nil, "ja"),
        (["en-SG", "en-GB"], nil, "en-US")
    ] as [([String], String?, String)])
    func rawTagsRemainSeparateFromWebLanguage(_ tags: [String], region: String?, web: String) {
        let locale = ShellLocale(preferredLanguages: tags)
        #expect(locale.deviceRegion == region)
        #expect(locale.webLanguage == web)
    }

    @MainActor
    @Test(arguments: ["en-US", "ja", "de-AT"])
    func TB_2_TB_3_nonKoreanStartupPreservesAirPreference(_ tag: String) {
        let shell = ShellFixture.shell(ShellFixture.state(startupPage: "3"), languages: [tag])
        #expect(shell.selected == .forecast)
        #expect(shell.screen == .tab(.forecast))
        #expect(shell.holder.state?.settings.startupPage == "3")
        #expect(shell.menuRows.contains(.nullschoolWind))
        #expect(!shell.menuRows.contains(.specialWeather))
    }
}
