import Testing
import TWDomain

/// The formats of the redesigned build (#3246): the anchored banner and App Open. #3263 (iOS 2.2.0) retired the native
/// card and the forecast interstitial: their Remote Config keys are neither registered nor read, and analytics drops an
/// event naming either format.
@MainActor
struct ForecastFormatConfigTests {
    @Test func theFormatsReportImpressionsAndFailuresOnlyAfterOptIn() {
        let sdk = FakeAnalyticsSdk()
        let analytics = UsageAnalytics(sdk: sdk, records: MemoryRecords(), trafficType: "development", region: "DE")
        analytics.start()
        for allowed in [false, true, false] {
            _ = analytics.setCollectionEnabled(allowed)
            let before = sdk.events.count
            for format in ["banner", "app_open"] {
                #expect(analytics.track("ad_lifecycle", ["ad_format": .text(format), "action": .text("impression")]) == allowed)
                #expect(analytics.track("ad_load_error", ["ad_format": .text(format), "error_code": .number(1)]) == allowed)
            }
            #expect(sdk.events.count == before + (allowed ? 4 : 0))
        }
    }

    /// specs/issue-3246.md "Units, validation and analytics": the redesigned build emits no `native` or `interstitial`
    /// format; an event naming one is dropped before the SDK, also after the opt-in.
    @Test func theRetiredNativeAndInterstitialFormatsAreDropped() {
        let sdk = FakeAnalyticsSdk()
        let analytics = UsageAnalytics(sdk: sdk, records: MemoryRecords(), trafficType: "development", region: "DE")
        analytics.start()
        _ = analytics.setCollectionEnabled(true)
        let before = sdk.events.count
        for format in ["native", "interstitial"] {
            for action in ["request", "loaded", "failed", "impression", "show", "hide", "show_failed"] {
                #expect(AnalyticsSchema.validate("ad_lifecycle", ["action": .text(action), "ad_format": .text(format)]) == nil,
                        "\(action) \(format)")
                #expect(!analytics.track("ad_lifecycle", ["action": .text(action), "ad_format": .text(format)]))
            }
            #expect(AnalyticsSchema.validate("ad_load_error", ["ad_format": .text(format), "error_code": .number(3)]) == nil)
            #expect(!analytics.track("ad_load_error", ["ad_format": .text(format), "error_code": .number(3)]))
        }
        #expect(sdk.events.count == before, "nothing reaches the SDK")
    }

    @Test func onlyTheBannerSwitchIsRegisteredWithFirebase() {
        let source = FakeRemoteConfig()
        let config = RemoteBannerConfig(source: source, clock: VirtualClock())
        config.load()
        #expect(source.values()["tw_app_banner_enabled"] == "false")
        for retired in ["tw_native_enabled", "tw_interstitial_enabled", "tw_interstitial_chance"] {
            #expect(source.values()[retired] == nil, "\(retired) is no default of this build")
        }
    }

    @Test func theBannerSwitchAppliesIndependentlyOfAMalformedAllAdsPair() {
        let source = FakeRemoteConfig()
        source.activated = ["tw_banner_enabled": "invalid", "tw_app_banner_enabled": "true"]
        source.held = ["fetch"]
        source.fetched = ["tw_app_banner_enabled": "false", "tw_banner_enabled": "invalid"]
        let config = RemoteBannerConfig(source: source, clock: VirtualClock())
        config.load()
        #expect(!config.ready && config.appBannerEnabled && config.policy == .default)
        source.answer("fetch", true)
        #expect(config.ready && !config.appBannerEnabled)
    }

    @Test func aFailedFetchKeepsTheStoredBannerSwitch() {
        let source = FakeRemoteConfig()
        source.activated = ["tw_app_banner_enabled": "true"]
        source.failing = ["fetch"]
        let config = RemoteBannerConfig(source: source, clock: VirtualClock())
        config.load()
        #expect(config.ready && config.appBannerEnabled)
    }

    @Test func aPublishedUpdateChangesTheBannerInAnOpenApp() {
        let source = FakeRemoteConfig()
        let config = RemoteBannerConfig(source: source, clock: VirtualClock())
        config.load()
        config.load()
        #expect(source.formatListeners == 1)
        var changes = 0
        config.onChange = { changes += 1 }
        source.publish(["tw_app_banner_enabled": "true"])
        #expect(config.ready && config.appBannerEnabled && changes == 1)
        source.publish(["tw_app_banner_enabled": "true"])
        source.publish(["tw_app_banner_enabled": "false"], activationSucceeds: false)
        #expect(config.appBannerEnabled && changes == 1)
        // A retired key changes nothing here (#3263).
        source.publish(["tw_native_enabled": "false", "tw_interstitial_enabled": "false", "tw_interstitial_chance": "0"])
        #expect(config.appBannerEnabled && changes == 1)
        source.publish(["tw_app_banner_enabled": "false"])
        #expect(!config.appBannerEnabled && changes == 2)
    }

    @Test(arguments: ["activated", "fetch"])
    func lateStartupSuccessAppliesTheBannerSwitchWithoutAnotherPublication(_ step: String) {
        let clock = VirtualClock()
        let source = FakeRemoteConfig()
        source.held = [step]
        let delayedValues = ["tw_app_banner_enabled": "true", "tw_banner_enabled": "false", "tw_banner_delay_seconds": "0"]
        if step == "activated" { source.activated = delayedValues } else { source.fetched = delayedValues }
        let config = RemoteBannerConfig(source: source, clock: clock)
        config.load()
        clock.advance(RemoteBannerConfig.timeoutMs)
        #expect(config.ready && !config.appBannerEnabled && config.policy == .default)
        var changes = 0
        config.onChange = { changes += 1 }
        source.answer(step, true)
        // The all-ads gate applies late too (#3211); the delay stays fixed after the timeout.
        #expect(config.appBannerEnabled && config.policy == BannerPolicy(enabled: false, delaySeconds: 0))
        #expect(changes == 1 && source.formatListeners == 1)
        source.publish(["tw_app_banner_enabled": "false"])
        #expect(!config.appBannerEnabled && changes == 2)
    }

    /// CODEX-3211-1: a late or published `tw_banner_enabled` false turns every format off with its format switches.
    @Test func aLateOrPublishedAllAdsGateApplies() {
        let clock = VirtualClock()
        let source = FakeRemoteConfig()
        source.held = ["fetch"]
        source.fetched = ["tw_banner_enabled": "false", "tw_banner_delay_seconds": "30", "tw_app_banner_enabled": "true"]
        let config = RemoteBannerConfig(source: source, clock: clock)
        config.load()
        clock.advance(RemoteBannerConfig.timeoutMs)
        #expect(config.ready && config.policy == .default && !config.appBannerEnabled)
        source.answer("fetch", true)
        #expect(!config.policy.enabled && config.policy.delaySeconds == 0 && config.appBannerEnabled, "the delay stays fixed")
        source.publish(["tw_banner_enabled": "true", "tw_banner_delay_seconds": "0", "tw_app_banner_enabled": "true"])
        #expect(config.policy.enabled)
        source.publish(["tw_banner_enabled": "false", "tw_banner_delay_seconds": "0"])
        #expect(!config.policy.enabled && config.appBannerEnabled, "the gate turns off while the banner switch stays on")
        source.publish(["tw_banner_enabled": "TRUE", "tw_banner_delay_seconds": "0"])
        #expect(!config.policy.enabled, "an invalid pair keeps the gate")
    }

    @Test func aConsentFailureIsNotAnAdImpressionOrLoadError() {
        #expect(AnalyticsSchema.validate("ad_lifecycle", ["ad_format": .text("consent"), "action": .text("consent_failed")]) != nil)
        #expect(AnalyticsSchema.validate("ad_lifecycle", ["ad_format": .text("consent"), "action": .text("impression")]) == nil)
        #expect(AnalyticsSchema.validate("ad_load_error", ["ad_format": .text("consent"), "error_code": .number(1)]) == nil)
        #expect(AnalyticsSchema.validate("weather_load", ["outcome": .text("success"), "duration_ms": .number(12),
                                                         "ad_format": .text("consent")])?.map(\.0) == ["outcome", "duration_ms"])
    }
}
