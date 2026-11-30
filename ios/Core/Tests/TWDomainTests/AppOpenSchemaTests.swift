import Testing
import TWDomain

/// The analytics schema of App Open (#3260, spec "Units, validation and analytics"): `app_open` in `ad_format` of
/// `ad_lifecycle` and `ad_load_error`, `show_failed` in `ad_lifecycle` `action`.
struct AppOpenSchemaTests {
    @Test("ad_lifecycle accepts ad_format=app_open for each action, show_failed included") func lifecycle() {
        for action in ["request", "loaded", "failed", "impression", "show", "hide", "show_failed"] {
            let safe = AnalyticsSchema.validate("ad_lifecycle", ["action": .text(action), "ad_format": .text("app_open")])
            #expect(safe?.map(\.0) == ["action", "ad_format"], "\(action)")
            #expect(safe?.last?.1 == .text("app_open"))
        }
    }

    @Test("ad_load_error accepts ad_format=app_open with its numeric code") func loadError() {
        #expect(AnalyticsSchema.validate("ad_load_error", ["ad_format": .text("app_open"), "error_code": .number(3)]) != nil)
        #expect(AnalyticsSchema.validate("ad_load_error", ["ad_format": .text("app_open"), "error_code": .number(1000)]) == nil)
    }

    @Test("Unknown values stay rejected; consent stays consent_failed only") func rejected() {
        #expect(AnalyticsSchema.validate("ad_lifecycle", ["action": .text("show_failed"), "ad_format": .text("consent")]) == nil)
        #expect(AnalyticsSchema.validate("ad_lifecycle", ["action": .text("dismissed"), "ad_format": .text("app_open")]) == nil)
        #expect(AnalyticsSchema.validate("ad_lifecycle", ["action": .text("show"), "ad_format": .text("App_Open")]) == nil)
        #expect(AnalyticsSchema.validate("ad_load_error", ["ad_format": .text("consent"), "error_code": .number(1)]) == nil)
    }
}
