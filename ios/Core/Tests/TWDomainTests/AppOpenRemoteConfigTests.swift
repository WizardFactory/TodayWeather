import Testing
import TWDomain

/// App Open's process-level Remote Config reader (#3260) fed by every activation the app's `RemoteBannerConfig` reads,
/// and the banner's full-screen hold (PR-4); case for case with the Android `AppOpenRemoteConfigTest` and
/// `AppOpenConfigTest` (#3258).
@MainActor
struct AppOpenRemoteConfigTests {
    /// The app's wiring: the banner configuration hands each activation to the one reader.
    @MainActor final class Wired {
        let clock = VirtualClock()
        let source = FakeRemoteConfig()
        let reader = AppOpenRemoteConfig()
        let config: RemoteBannerConfig
        var changes = 0
        init() {
            config = RemoteBannerConfig(source: source, clock: clock)
            reader.follow(config)
            reader.onChange = { [unowned self] in changes += 1 }
        }
    }

    @Test("RC-10: before any activation and without Firebase the defaults apply") func rc10() {
        let reader = AppOpenRemoteConfig()
        #expect(reader.current == AppOpenRemoteConfig.Values(allAds: true, settings: AppOpenSettings(enabled: false, chance: 30, dailyCap: 1)))
        let offline = RemoteBannerConfig(source: nil, clock: VirtualClock())
        offline.onActivated = { reader.activated($0) }
        offline.load()
        #expect(reader.current == .default, "no Firebase: nothing activates")
    }

    @Test("RC-10: the in-app defaults are registered with Firebase and apply on a fresh install") func rc10Defaults() {
        let w = Wired()
        w.source.failing = ["fetch"]
        w.config.load()
        #expect(w.source.values()["tw_app_open_enabled"] == "false")
        #expect(w.source.values()["tw_app_open_chance"] == "30")
        #expect(w.source.values()["tw_app_open_daily_cap"] == "1")
        #expect(w.reader.current == .default)
    }

    @Test("RC-9: a failed fetch keeps the earlier activated values") func rc9() {
        let w = Wired()
        w.source.activated = ["tw_app_open_enabled": "true", "tw_app_open_chance": "70", "tw_app_open_daily_cap": "3"]
        w.source.failing = ["fetch"]
        w.config.load()
        #expect(w.reader.current.settings == AppOpenSettings(enabled: true, chance: 70, dailyCap: 3))
    }

    @Test("RC-11: values activated in the running process reach the reader, also after the 12-second deadline") func rc11() {
        let w = Wired()
        w.source.held = ["fetch"]
        w.source.fetched = ["tw_app_open_enabled": "true", "tw_app_open_chance": "100"]
        w.config.load()
        #expect(!w.reader.current.settings.enabled)
        w.clock.advance(RemoteBannerConfig.timeoutMs)
        #expect(w.config.ready)
        w.source.answer("fetch", true)
        #expect(w.reader.current.settings == AppOpenSettings(enabled: true, chance: 100, dailyCap: 1), "a late fetch applies")
        // Realtime: a published App Open-only change is activated and read.
        w.source.publish(["tw_app_open_daily_cap": "3"])
        #expect(w.reader.current.settings.dailyCap == 3)
    }

    @Test("RC-15, RC-8: tw_banner_enabled=false activated after the deadline stops App Open; one activation is one change") func rc15() {
        let w = Wired()
        w.source.activated = ["tw_app_open_enabled": "true"]
        w.source.held = ["fetch"]
        w.source.fetched = ["tw_banner_enabled": "false", "tw_banner_delay_seconds": "0", "tw_app_open_chance": "50"]
        w.config.load()
        #expect(w.reader.current.allAds && w.reader.current.settings.enabled)
        let before = w.changes
        w.clock.advance(RemoteBannerConfig.timeoutMs)
        w.source.answer("fetch", true)
        #expect(!w.reader.current.allAds)
        #expect(w.changes == before + 1, "both values of one activation are one change")
        #expect(w.config.policy.enabled == false, "the banner policy also follows the all-ads value, as before")
    }

    @Test("RC-13: an invalid pair after a valid off keeps App Open off") func rc13() {
        let w = Wired()
        w.source.activated = ["tw_banner_enabled": "false", "tw_banner_delay_seconds": "0", "tw_app_open_enabled": "true"]
        w.source.fetched = ["tw_banner_enabled": "maybe", "tw_banner_delay_seconds": "0"]
        w.config.load()
        #expect(!w.reader.current.allAds)
        w.source.publish(["tw_banner_enabled": "true", "tw_banner_delay_seconds": "999"])
        #expect(!w.reader.current.allAds, "still invalid: the last valid value holds")
        w.source.publish(["tw_banner_enabled": "true", "tw_banner_delay_seconds": "5"])
        #expect(w.reader.current.allAds)
    }

    @Test("CODEX-3267-10: a delay-only Realtime fix that makes the pair valid reaches App Open; the banner keeps its delay")
    func delayOnlyFix() {
        let w = Wired()
        w.source.activated = ["tw_banner_enabled": "true", "tw_banner_delay_seconds": "10", "tw_app_open_enabled": "true"]
        w.config.load()
        #expect(w.config.ready && w.reader.current.allAds && w.config.policy.delaySeconds == 10)
        // An invalid pair is published: the last valid gate holds.
        w.source.publish(["tw_banner_enabled": "false", "tw_banner_delay_seconds": "999"])
        #expect(w.reader.current.allAds)
        // The operator fixes only the delay: the pair (false, 0) is valid.
        let changes = w.changes
        var formatChanges = 0
        w.config.onChange = { formatChanges += 1 }
        w.source.publish(["tw_banner_delay_seconds": "0"])
        #expect(!w.reader.current.allAds, "App Open's all-ads gate follows the fixed pair")
        #expect(w.changes == changes + 1)
        // CODEX-3267-20: the banner keeps its running state, as before #3260.
        #expect(w.config.policy.enabled, "the other formats' gate is not re-read for a delay-only update")
        #expect(formatChanges == 0, "no format eligibility re-runs")
        #expect(w.config.policy.delaySeconds == 10, "the banner's delay stays as it was at the deadline")
        // A later format update re-reads the activated values, as the base build did after any activation.
        w.source.publish(["tw_app_banner_enabled": "true"])
        #expect(!w.config.policy.enabled && w.config.appBannerEnabled && formatChanges == 1)
    }

    /// #3263: this build no longer reads the retired native and interstitial keys, so their updates are not activated.
    @Test("CODEX-3267-10: the Realtime filter covers both keys of the pair, the banner's and App Open's keys, and nothing else")
    func realtimeFilter() {
        for key in ["tw_banner_enabled", "tw_banner_delay_seconds", "tw_app_banner_enabled", "tw_app_open_enabled",
                    "tw_app_open_chance", "tw_app_open_daily_cap"] {
            #expect(RemoteBannerConfig.activatesUpdate([key]), "\(key)")
        }
        for retired in ["tw_native_enabled", "tw_interstitial_enabled", "tw_interstitial_chance"] {
            #expect(!RemoteBannerConfig.activatesUpdate([retired]), "\(retired)")
        }
        #expect(!RemoteBannerConfig.activatesUpdate(["unrelated_key"]))
        #expect(!RemoteBannerConfig.activatesUpdate([]))
    }

    @Test("RC-7: invalid App Open values fall back per key and leave the other formats alone") func rc7() {
        let w = Wired()
        w.source.activated = ["tw_app_open_enabled": "true", "tw_app_open_chance": "3.5", "tw_app_open_daily_cap": "7",
                              "tw_app_banner_enabled": "true"]
        w.config.load()
        #expect(w.reader.current.settings == AppOpenSettings(enabled: true, chance: 30, dailyCap: 7))
        #expect(w.config.appBannerEnabled)
    }

    @Test("CODEX-3349-1: the reader follows the source at an activation's callback and at a decision's `sync`, not in between")
    func readsAtCallbacksAndSyncs() {
        let w = Wired()
        w.source.activated = ["tw_app_open_enabled": "true"]
        w.config.load()
        // The active values are replaced and the activation's callback has not arrived: `current` is the last read.
        w.source.current["tw_app_open_enabled"] = "false"
        #expect(w.reader.current.settings.enabled)
        let before = w.changes
        w.reader.sync()
        #expect(!w.reader.current.settings.enabled && w.changes == before + 1, "a decision's read applies them as one change")
        w.reader.sync()
        #expect(w.changes == before + 1, "the same values are no change")
        // RC-13 holds for a read at a decision too: an invalid pair keeps the last valid all-ads value.
        w.source.current["tw_banner_enabled"] = "maybe"
        w.reader.sync()
        #expect(w.reader.current.allAds && w.changes == before + 1)
    }

    @Test("CODEX-3349-1: without a followed configuration, and before its first activation was read, `sync` reads nothing")
    func syncWithoutASource() {
        let alone = AppOpenRemoteConfig()
        alone.sync()
        #expect(alone.current == .default)
        let w = Wired()
        w.source.held = ["activated"]
        w.config.load()
        w.source.current["tw_app_open_enabled"] = "true"
        w.reader.sync()
        #expect(w.reader.current == .default && w.changes == 0, "Firebase's stored values are not loaded yet")
    }

    /// The banner's decisions of a template that also carries the App Open keys and the keys older builds read.
    struct Banner: Equatable {
        var appBanner: Bool, policy: BannerPolicy
    }

    private func banner(_ fetched: [String: String]) -> Banner {
        let source = FakeRemoteConfig()
        source.fetched = fetched
        let config = RemoteBannerConfig(source: source, clock: VirtualClock())
        config.load()
        return Banner(appBanner: config.appBannerEnabled, policy: config.policy)
    }

    /// #3263: the template keeps `tw_native_enabled`, `tw_interstitial_enabled` and `tw_interstitial_chance` for
    /// builds before 2.2.0; this build resolves the banner the same with or without them and with the App Open keys.
    @Test("The App Open keys and the keys of older builds change no banner decision") func otherKeys() {
        let templates: [[String: String]] = [
            [:],
            ["tw_banner_enabled": "true", "tw_banner_delay_seconds": "20"],
            ["tw_app_banner_enabled": "true", "tw_banner_enabled": "false", "tw_banner_delay_seconds": "0"],
            ["tw_app_banner_enabled": "true", "tw_banner_enabled": "true", "tw_banner_delay_seconds": "0"],
        ]
        let appOpen = ["tw_app_open_enabled": "true", "tw_app_open_chance": "100", "tw_app_open_daily_cap": "99999999999999999999"]
        let retired = ["tw_native_enabled": "false", "tw_interstitial_enabled": "false", "tw_interstitial_chance": "100"]
        for template in templates {
            #expect(banner(template.merging(appOpen) { $1 }) == banner(template), "\(template)")
            #expect(banner(template.merging(retired) { $1 }) == banner(template), "\(template)")
        }
    }

    @Test("An App Open-only or retired-key Realtime update changes no banner decision") func otherKeysRealtime() {
        let source = FakeRemoteConfig()
        source.fetched = ["tw_app_banner_enabled": "true"]
        let config = RemoteBannerConfig(source: source, clock: VirtualClock())
        var changes = 0
        config.onChange = { changes += 1 }
        config.load()
        let before = changes
        source.publish(["tw_app_open_enabled": "true", "tw_app_open_chance": "0"])
        source.publish(["tw_native_enabled": "false", "tw_interstitial_enabled": "false"])
        #expect(changes == before, "no format eligibility re-runs")
        #expect(config.appBannerEnabled && config.policy.enabled)
    }

    // MARK: PR-4

    @Test("PR-4: the banner hides while App Open shows and stays hidden until the next interaction") func pr4() {
        let run = BannerPolicyTests.Ads()
        run.reserve()
        run.ads.onAdapterReady()
        run.banner.load()
        #expect(run.ads.shown)
        run.ads.holdForFullScreen()
        #expect(!run.ads.shown && run.ads.heldForFullScreen)
        #expect(run.banner.destroys == 0, "the banner stays loaded")
        run.ads.setShowAds(true)
        run.ads.configChanged()
        #expect(!run.ads.shown, "nothing else shows it while held")
        run.ads.releaseFullScreenHold()
        #expect(run.ads.shown)
        #expect(run.tracked.suffix(2) == ["ad_lifecycle hide", "ad_lifecycle show"])
        run.ads.releaseFullScreenHold()
        #expect(run.tracked.suffix(2) == ["ad_lifecycle hide", "ad_lifecycle show"], "a second release changes nothing")
    }

    @Test("PR-4: a hold before the banner loads keeps it hidden after the load") func pr4BeforeLoad() {
        let run = BannerPolicyTests.Ads()
        run.reserve()
        run.ads.holdForFullScreen()
        run.ads.onAdapterReady()
        run.banner.load()
        #expect(!run.ads.shown && run.banner.creates == 0, "#3261: no request while held")
        run.ads.releaseFullScreenHold()
        run.banner.load()
        #expect(run.ads.shown)
    }

    @Test("RC-12: a 60-second banner delay does not move App Open's values; the banner waits") func rc12() {
        let w = Wired()
        w.source.activated = ["tw_banner_enabled": "true", "tw_banner_delay_seconds": "60", "tw_app_open_enabled": "true"]
        w.config.load()
        #expect(w.reader.current.allAds && w.reader.current.settings.enabled, "App Open needs no time")
        #expect(w.config.policy.delaySeconds == 60)
    }
}
