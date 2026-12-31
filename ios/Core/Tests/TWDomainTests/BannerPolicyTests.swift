import Foundation
import Testing
import TWDomain

/// The banner policy (#2964 AC1, V21): TwAds's `applyVisibility` as a decision, the banner's loads and visibility, and
/// the Remote Config pair `tw_banner_enabled` / `tw_banner_delay_seconds` with its defaults, validation and timeout.
/// Ported from the Android `BannerGateTest` and `TwAdsTest` (AN-15).
@MainActor
struct BannerPolicyTests {
    static let ready = BannerInputs(ready: true, enableAds: true, requestShow: nil, bannerLoaded: true,
                                    policy: .default, policyReady: true, sinceStartMs: 0)

    static func with(_ change: (inout BannerInputs) -> Void) -> BannerInputs {
        var inputs = ready
        change(&inputs)
        return inputs
    }

    // MARK: Gate

    @Test func nothingHappensBeforeTheAdsAreReady() {
        #expect(BannerGate.decide(Self.with { $0.ready = false }) == nil)
    }

    @Test func aLoadedBannerShowsAtOnceWithTheDefaultPolicy() {
        #expect(BannerGate.decide(Self.ready) == BannerDecision(show: true, recheckInMs: nil, eligible: true))
        #expect(BannerPolicy.default == BannerPolicy(enabled: true, delaySeconds: 0))
        #expect(RemoteBannerPolicy.defaults == ["tw_banner_enabled": "true", "tw_banner_delay_seconds": "0"])
    }

    @Test func theFirstBannerAndTheExposureWaitForTheFinishedPolicy() {
        #expect(BannerGate.decide(Self.with { $0.policyReady = false }) == BannerDecision(show: false, recheckInMs: nil, eligible: false))
    }

    @Test func theDelayCountsFromTheAppOpening() {
        let delayed = Self.with { $0.policy = BannerPolicy(enabled: true, delaySeconds: 30); $0.sinceStartMs = 10_000 }
        #expect(BannerGate.decide(delayed) == BannerDecision(show: false, recheckInMs: 20_000, eligible: true))
        #expect(BannerGate.decide(Self.with { $0.policy = BannerPolicy(enabled: true, delaySeconds: 30); $0.sinceStartMs = 30_000 })
                == BannerDecision(show: true, recheckInMs: nil, eligible: true))
        let unloaded = Self.with { $0.policy = BannerPolicy(enabled: true, delaySeconds: 5); $0.bannerLoaded = false; $0.sinceStartMs = 1000 }
        #expect(BannerGate.decide(unloaded) == BannerDecision(show: false, recheckInMs: 4000, eligible: false))
    }

    @Test func theKillSwitchAndAHidingPage() {
        #expect(BannerGate.decide(Self.with { $0.policy = BannerPolicy(enabled: false, delaySeconds: 30) })
                == BannerDecision(show: false, recheckInMs: nil, eligible: false))
        #expect(BannerGate.decide(Self.with { $0.requestShow = false; $0.policy = BannerPolicy(enabled: true, delaySeconds: 30) })
                == BannerDecision(show: false, recheckInMs: nil, eligible: false))
        #expect(BannerGate.decide(Self.with { $0.requestShow = true }) == BannerDecision(show: true, recheckInMs: nil, eligible: true))
        #expect(BannerGate.decide(Self.with { $0.enableAds = false; $0.requestShow = true })
                == BannerDecision(show: false, recheckInMs: nil, eligible: false))
        #expect(BannerGate.decide(Self.with { $0.enableAds = nil }) == BannerDecision(show: false, recheckInMs: nil, eligible: false))
    }

    @Test func theRemoteConfigPairIsReadWholeOrNotAtAll() {
        func read(_ flag: String?, _ delay: String?) -> BannerPolicy? {
            var values: [String: String] = [:]
            values["tw_banner_enabled"] = flag
            values["tw_banner_delay_seconds"] = delay
            return RemoteBannerPolicy.parse(values)
        }
        #expect(read("true", "0") == BannerPolicy(enabled: true, delaySeconds: 0))
        #expect(read("false", "120") == BannerPolicy(enabled: false, delaySeconds: 120))
        #expect(read("true", "007") == BannerPolicy(enabled: true, delaySeconds: 7))
        for (flag, delay) in [("TRUE", "0"), ("1", "0"), ("", "0"), (nil, "0"), ("true", "-1"), ("true", "1.5"), ("true", " 5"),
                              ("true", "5 "), ("true", "121"), ("true", "99999999999999999999"), ("true", ""), ("true", nil),
                              ("true", "٣"), ("false", "1e2")] as [(String?, String?)] {
            #expect(read(flag, delay) == nil, "\(String(describing: flag))/\(String(describing: delay))")
        }
    }

    // MARK: Remote Config

    final class Logs {
        var lines: [String] = []
    }

    @Test func activatedValuesFirstThenTheFetch() {
        let clock = VirtualClock()
        let source = FakeRemoteConfig()
        source.activated = ["tw_banner_enabled": "false", "tw_banner_delay_seconds": "0"]
        source.fetched = ["tw_banner_enabled": "true", "tw_banner_delay_seconds": "30"]
        source.held = ["fetch"]
        let logs = Logs()
        let config = RemoteBannerConfig(source: source, clock: clock, log: { logs.lines.append($0) })
        var changes: [(BannerPolicy, Bool)] = []
        config.onChange = { changes.append((config.policy, config.ready)) }
        config.load()
        #expect(source.calls == ["defaults", "settings 10 3600", "activated", "fetch"])
        #expect(config.policy == BannerPolicy(enabled: false, delaySeconds: 0) && !config.ready, "an offline start keeps the kill switch")
        source.answer("fetch", true)
        #expect(config.policy == BannerPolicy(enabled: true, delaySeconds: 30) && config.ready)
        #expect(logs.lines == ["remote_config applied"])
        #expect(changes.map(\.1) == [false, false, true])
    }

    @Test func aFailedFetchKeepsTheActivatedPolicy() {
        let source = FakeRemoteConfig()
        source.activated = ["tw_banner_enabled": "true", "tw_banner_delay_seconds": "15"]
        source.failing = ["fetch"]
        let logs = Logs()
        let config = RemoteBannerConfig(source: source, clock: VirtualClock(), log: { logs.lines.append($0) })
        config.load()
        #expect(config.policy == BannerPolicy(enabled: true, delaySeconds: 15) && config.ready)
        #expect(logs.lines == ["remote_config bridge_or_fetch_failed"])
    }

    @Test func anInvalidPairKeepsTheDefaults() {
        let source = FakeRemoteConfig()
        source.fetched = ["tw_banner_enabled": "false", "tw_banner_delay_seconds": "121"]
        let logs = Logs()
        let config = RemoteBannerConfig(source: source, clock: VirtualClock(), log: { logs.lines.append($0) })
        config.load()
        #expect(config.policy == .default && config.ready)
        #expect(logs.lines == ["remote_config invalid_values", "remote_config applied"],
                "the defaults are valid; the fetched pair is rejected whole")
        let rejected = RemoteBannerConfig(source: { let s = FakeRemoteConfig(); s.activated = ["tw_banner_enabled": "1"]; s.fetched = [:]; return s }(),
                                          clock: VirtualClock(), log: { logs.lines.append($0) })
        rejected.load()
        #expect(rejected.policy == .default)
        #expect(logs.lines.contains("remote_config invalid_values"))
    }

    @Test func twelveSecondsBoundTheDelayAndALateKillSwitchStillApplies() {
        let clock = VirtualClock()
        let source = FakeRemoteConfig()
        source.fetched = ["tw_banner_enabled": "false", "tw_banner_delay_seconds": "0"]
        source.held = ["fetch"]
        let logs = Logs()
        let config = RemoteBannerConfig(source: source, clock: clock, log: { logs.lines.append($0) })
        config.load()
        clock.advance(11_999)
        #expect(!config.ready)
        clock.advance(1)
        #expect(config.ready && config.policy == .default)
        source.answer("fetch", true)
        // #3211: tw_banner_enabled gates every format on iOS and applies late, as the format switches do; the delay
        // stays as it was at the timeout.
        #expect(config.policy == BannerPolicy(enabled: false, delaySeconds: 0), "a late kill switch applies")
        #expect(logs.lines == ["remote_config timeout"])
    }

    @Test func withoutFirebaseTheDefaultsApplyAtOnce() {
        let config = RemoteBannerConfig(source: nil, clock: VirtualClock())
        config.load()
        #expect(config.ready && config.policy == .default)
    }


    // MARK: TwAds

    /// The strip of an iPhone 16 in portrait (393 pt less the 16 pt margins).
    static let width = 361

    @MainActor
    final class Ads {
        let clock = VirtualClock()
        let banner = FakeBanner()
        let source = FakeRemoteConfig()
        var tracked: [String] = []
        var shown: [Bool] = []
        var wanted: [Bool] = []
        private(set) var ads: TwAds!

        /// `switch` is `tw_app_banner_enabled` in the stored and fetched values (#3211); nil leaves it out.
        init(policy: [String: String]? = nil, holdFetch: Bool = false, sessionStart: Int64 = 0, switch bannerSwitch: String? = "true") {
            if let bannerSwitch { source.activated[RemoteBannerConfig.appBannerEnabledKey] = bannerSwitch }
            source.fetched = policy.map { policy in
                bannerSwitch.map { policy.merging([RemoteBannerConfig.appBannerEnabledKey: $0]) { $1 } } ?? policy
            }
            if holdFetch { source.held = ["fetch"] }
            let config = RemoteBannerConfig(source: source, clock: clock)
            config.onChange = { [unowned self] in self.ads?.configChanged() }
            ads = TwAds(adapter: banner, config: config, clock: clock, sessionStart: sessionStart,
                        track: { [unowned self] name, params in
                            let value = params["action"] ?? params["delay_seconds"]
                            switch value {
                            case .text(let text)?: self.tracked.append("\(name) \(text)")
                            case .number(let n)?: self.tracked.append("\(name) \(Int(n))")
                            case nil: self.tracked.append(name)
                            }
                        })
            ads.onShownChange = { [unowned self] in self.shown.append($0) }
            ads.onWantedChange = { [unowned self] in self.wanted.append($0) }
        }

        /// The shell reserved and laid out a strip `width` wide (and `height` high) that the window has a slot of,
        /// nothing covering it.
        func reserve(_ width: Int = BannerPolicyTests.width, height: Int = BannerPolicyTests.height) {
            let strip = Strip(width: width, height: height)
            ads.place(slot: strip, reserved: strip, covered: false)
        }

        /// The shell's report in widths, at the default adaptive height.
        func place(_ slot: Int?, _ reserved: Int?, covered: Bool) {
            ads.place(slot: BannerPolicyTests.strip(slot), reserved: BannerPolicyTests.strip(reserved), covered: covered)
        }
    }

    /// The adaptive banner's height for the strips of these tests.
    static let height = 56

    static func strip(_ width: Int?) -> Strip? { width.map { Strip(width: $0, height: height) } }

    @Test func theBannerLoadsOnlyWhenTheAdsAreReadyAndShowsWhenLoaded() {
        let run = Ads()
        run.reserve()
        #expect(run.banner.creates == 0, "no request before UMP and the ATT answer")
        run.ads.onAdapterReady()
        #expect(run.banner.widths == [Self.width] && !run.ads.shown)
        run.banner.load()
        #expect(run.ads.shown && run.shown == [true])
        #expect(run.tracked == ["ad_policy_exposure 0", "ad_lifecycle show"])
        run.ads.onAdapterReady()
        #expect(run.banner.creates == 1)
    }

    @Test func aNetworkFailureRecoversOnlyAfterAnEligibleReportAndMatchingReservation() throws {
        let run = Ads()
        let width = Self.width
        run.reserve()
        run.ads.onAdapterReady()
        run.clock.advance(10_000)
        run.banner.fail(.network)
        #expect(!run.ads.wanted)
        run.place(width, nil, covered: false)

        run.clock.advance(119_999)
        run.place(width, nil, covered: false)
        #expect(!run.ads.wanted, "cooldown runs from the failure")
        run.ads.withdrawReport()
        run.clock.advance(1)
        #expect(!run.ads.wanted, "elapsed time does not create a report")
        run.place(width, width, covered: true)
        #expect(!run.ads.wanted)
        run.ads.setAppCovered(true)
        run.place(width, nil, covered: false)
        #expect(!run.ads.wanted)
        run.ads.setAppCovered(false)
        run.place(width, nil, covered: false)
        #expect(run.ads.wanted, "the report reopens reservation")
        run.place(width, width + 1, covered: false)
        #expect(run.banner.widths == [width])
        run.ads.setShowAds(false)
        run.reserve()
        #expect(run.banner.widths == [width])
        run.ads.setShowAds(true)
        #expect(run.banner.widths == [width, width])
        let refresh = try #require(run.banner.pending.last?.failed)
        run.banner.load()
        #expect(run.ads.shown)
        refresh(.network)
        #expect(run.ads.shown, "a refresh failure cannot change a settled load")

        run.clock.advance(5_000)
        run.reserve(width, height: Self.height + 10)
        #expect(run.banner.widths == [width, width, width], "a new height uses the existing placement rule")
        run.banner.fail(.network)
        run.clock.advance(120_000)
        run.reserve()
        #expect(!run.ads.wanted && run.banner.creates == 3, "the width already used its retry")
    }

    @Test func synchronousRetryFailureAndAnOldCallbackCannotReopenTheWidth() throws {
        let run = Ads()
        run.banner.recoveryFailsSynchronously = true
        run.reserve()
        run.ads.onAdapterReady()
        let oldLoad = try #require(run.banner.pending.first?.loaded)
        run.banner.fail(.network)
        run.clock.advance(120_000)
        run.reserve()
        oldLoad()
        #expect(!run.ads.shown)
        for _ in 0..<2 {
            run.clock.advance(120_000)
            run.place(Self.width, nil, covered: false)
            run.reserve(Self.width, height: Self.height + 10)
        }
        #expect(!run.ads.wanted && run.banner.widths == [Self.width, Self.width])
    }

    @Test func retryHistoryIsPerWidthAndClearedByEligibilityOrWindowChanges() {
        let run = Ads()
        let width = Self.width
        run.reserve()
        run.ads.onAdapterReady()
        run.banner.fail(.network)
        run.clock.advance(5_000)
        run.reserve(width + 1)
        run.banner.fail(.other)
        #expect(run.banner.widths == [width, width + 1], "cooldown at one width leaves other widths open")
        run.clock.advance(115_000)
        run.reserve(width + 1)
        #expect(!run.ads.wanted, "an ambiguous failure is suppressed")
        run.place(width, nil, covered: false)
        #expect(run.ads.wanted)
        run.ads.setPermitted(false)
        #expect(!run.ads.wanted)
        run.ads.setPermitted(true)
        run.reserve()
        #expect(run.banner.widths == [width, width + 1, width])
        run.banner.fail(.network)
        run.ads.ownerChanged()
        run.reserve()
        run.clock.advance(5_000)
        #expect(run.banner.widths == [width, width + 1, width, width], "the new owner retains spacing and starts with no width history")
    }

    /// The delay holds the strip and the request (CODEX-3266-1 on Android): nothing preloads.
    @Test func theDelayHoldsTheStripAndTheOneExposure() {
        let run = Ads(policy: ["tw_banner_enabled": "true", "tw_banner_delay_seconds": "30"])
        run.clock.advance(10_000)
        run.place(Self.width, nil, covered: false)
        run.ads.onAdapterReady()
        #expect(run.banner.creates == 0 && !run.ads.wanted, "no strip and no request during the delay")
        run.clock.advance(19_999)
        #expect(!run.ads.wanted)
        run.clock.advance(1)
        #expect(run.ads.wanted && run.banner.creates == 0, "a slot is no reservation")
        run.reserve()
        #expect(run.banner.creates == 1 && !run.ads.shown, "inert while it loads")
        run.banner.load()
        #expect(run.ads.shown)
        run.ads.setShowAds(false)
        run.ads.setShowAds(true)
        #expect(run.tracked.filter { $0.hasPrefix("ad_policy_exposure") }.count == 1, "one exposure per app open")
        #expect(run.shown == [false, true, false, true])
    }

    @Test func theKillSwitchRequestsNoBanner() {
        let run = Ads(policy: ["tw_banner_enabled": "false", "tw_banner_delay_seconds": "0"])
        run.reserve()
        run.ads.onAdapterReady()
        #expect(run.banner.creates == 0, "tw_banner_enabled false: no ad format loads (#3211 AC4)")
        #expect(!run.ads.shown && run.shown == [false] && !run.ads.wanted)
        #expect(run.tracked == ["ad_lifecycle hide"], "no exposure while the kill switch is on")
    }

    @Test func theFirstRequestWaitsForTheFinishedPolicy() {
        let run = Ads(policy: ["tw_banner_enabled": "true", "tw_banner_delay_seconds": "0"], holdFetch: true)
        run.reserve()
        run.ads.onAdapterReady()
        #expect(run.banner.creates == 0, "the fetch may still turn the banner off")
        #expect(!run.ads.shown)
        run.clock.advance(12_000)
        #expect(run.banner.creates == 1, "after the 12 s bound the activated or default policy applies")
        run.banner.load()
        #expect(run.ads.shown)
    }

    // MARK: Format switches (#3211)

    @Test func theDefaultsRequestNoBanner() {
        let run = Ads(switch: nil)
        run.reserve()
        run.ads.onAdapterReady()
        run.clock.advance(60_000)
        #expect(run.source.values()[RemoteBannerConfig.appBannerEnabledKey] == "false", "registered off in the defaults")
        #expect(run.banner.creates == 0 && !run.ads.shown && !run.ads.wanted)
        #expect(!run.tracked.contains { $0.hasPrefix("ad_policy_exposure") })
    }

    @Test func anOfflineFirstStartReadsTheDefaultsOnly() {
        let source = FakeRemoteConfig()
        source.failing = ["fetch"]
        let config = RemoteBannerConfig(source: source, clock: VirtualClock())
        config.load()
        #expect(config.ready && !config.appBannerEnabled && config.policy == .default)
    }

    /// Only exactly "true" turns the banner on; the retired `tw_native_enabled` (#3263) has no effect on it.
    @Test(arguments: [
        ("true", "true", true), ("true", "false", true), ("false", "true", false),
        ("false", "false", false), ("TRUE", "true", false), ("1", "true", false),
    ] as [(String, String, Bool)])
    func onlyTrueTurnsTheBannerOn(_ banner: String, _ native: String, _ bannerOn: Bool) {
        let source = FakeRemoteConfig()
        source.fetched = ["tw_app_banner_enabled": banner, "tw_native_enabled": native,
                          "tw_banner_enabled": "true", "tw_banner_delay_seconds": "0"]
        let config = RemoteBannerConfig(source: source, clock: VirtualClock())
        config.load()
        #expect(config.appBannerEnabled == bannerOn && config.policy.enabled)
    }

    @Test func aPublishedSwitchRequestsTheBannerAndTurningItOffDestroysIt() {
        let run = Ads(switch: "false")
        run.reserve()
        run.ads.onAdapterReady()
        #expect(run.banner.creates == 0 && !run.ads.wanted)
        run.source.publish([RemoteBannerConfig.appBannerEnabledKey: "true"])
        #expect(run.banner.creates == 1, "an open app applies the published switch")
        run.banner.load()
        #expect(run.ads.shown)
        run.source.publish([RemoteBannerConfig.appBannerEnabledKey: "false"])
        #expect(!run.ads.shown && run.banner.destroys == 1 && !run.ads.wanted, "no empty strip stays")
        run.clock.advance(10_000)
        run.reserve(600)
        #expect(run.banner.creates == 1, "a new width loads nothing while the banner is off")
    }

    /// CODEX-3211-1: a late kill switch destroys what the stored values requested.
    @Test func aLateKillSwitchRequestsNothing() {
        let run = Ads(policy: ["tw_banner_enabled": "false", "tw_banner_delay_seconds": "0"], holdFetch: true)
        run.reserve()
        run.ads.onAdapterReady()
        run.clock.advance(RemoteBannerConfig.timeoutMs)
        #expect(run.banner.creates == 1, "the stored values allowed it at the timeout")
        run.source.answer("fetch", true)
        #expect(!run.ads.shown && run.banner.destroys == 1, "the late kill switch destroys the request")
        run.banner.load()
        #expect(!run.ads.shown)
    }

    @Test func withdrawnPermissionHidesAndDestroysTheBannerAndAReturnLoadsANewOne() {
        let run = Ads()
        run.reserve()
        run.ads.onAdapterReady()
        run.banner.load()
        #expect(run.ads.shown)
        run.ads.setPermitted(false)
        #expect(!run.ads.shown && run.banner.destroys == 1 && !run.ads.wanted)
        run.clock.advance(5000)
        run.ads.setPermitted(true)
        #expect(run.banner.creates == 2)
        run.banner.load()
        #expect(run.ads.shown)
    }

    /// A withdrawal after a no-fill releases the failed banner's view and forgets the no-fill.
    @Test func aWithdrawalAfterANoFillReleasesTheFailedBanner() {
        let run = Ads()
        run.reserve()
        run.ads.onAdapterReady()
        run.banner.fail()
        #expect(run.banner.destroys == 0 && !run.ads.wanted)
        run.ads.setPermitted(false)
        #expect(run.banner.destroys == 1, "the failed view goes")
        run.clock.advance(5000)
        run.ads.setPermitted(true)
        #expect(run.ads.wanted && run.banner.widths == [Self.width, Self.width], "a new consent may try the width again")
    }

    @Test func aPageHidesTheBanner() {
        let run = Ads()
        run.reserve()
        run.ads.setShowAds(false)
        run.ads.onAdapterReady()
        #expect(run.banner.creates == 0 && !run.ads.wanted)
        run.ads.setShowAds(true)
        run.banner.load()
        #expect(run.ads.shown)
    }

    @Test func aFailedLoadShowsNothing() {
        let run = Ads()
        run.reserve()
        run.ads.onAdapterReady()
        run.banner.fail()
        #expect(!run.ads.shown && run.shown == [false])
        #expect(run.tracked == ["ad_lifecycle hide"], "the first decision's hide, as the plugin's first; no exposure")
    }

    /// PR-4 (#3260, #3372): the banner hides for App Open's presentation and returns at its end, still loaded.
    @Test func PR_4_theBannerIsHiddenForAppOpenUntilItsPresentationEnds() {
        let run = Ads()
        run.reserve()
        run.ads.onAdapterReady()
        run.banner.load()
        run.ads.holdForFullScreen()
        #expect(!run.ads.shown && !run.ads.wanted && run.banner.destroys == 0)
        run.ads.releaseFullScreenHold()
        #expect(run.ads.shown && run.banner.creates == 1)
        #expect(run.tracked == ["ad_policy_exposure 0", "ad_lifecycle show", "ad_lifecycle hide", "ad_lifecycle show"])
    }

    /// PR-4 (#3372): the end of the hold only removes the hold. A banner still loading, without a fill or inside its
    /// delay follows its ordinary rules; nothing is shown or requested because App Open closed.
    @Test func PR_4_theEndOfTheHoldForcesNoShowAndNoRequest() {
        // Still loading when the hold ends: it shows when its load answers; no second request.
        let loading = Ads()
        loading.reserve()
        loading.ads.onAdapterReady()
        loading.ads.holdForFullScreen()
        loading.ads.releaseFullScreenHold()
        #expect(!loading.ads.shown && loading.banner.creates == 1)
        loading.banner.load()
        #expect(loading.ads.shown && loading.banner.creates == 1)
        // No fill for this width: the hold's end requests nothing and wants no strip.
        let unfilled = Ads()
        unfilled.reserve()
        unfilled.ads.onAdapterReady()
        unfilled.banner.fail()
        unfilled.ads.holdForFullScreen()
        unfilled.ads.releaseFullScreenHold()
        #expect(!unfilled.ads.shown && !unfilled.ads.wanted && unfilled.banner.creates == 1)
        // Inside `tw_banner_delay_seconds`: the banner still waits for its delay.
        let delayed = Ads(policy: ["tw_banner_enabled": "true", "tw_banner_delay_seconds": "30"])
        delayed.reserve()
        delayed.ads.onAdapterReady()
        delayed.ads.holdForFullScreen()
        delayed.ads.releaseFullScreenHold()
        #expect(!delayed.ads.shown && !delayed.ads.wanted && delayed.banner.creates == 0)
        delayed.clock.advance(30_000)
        #expect(delayed.ads.wanted && delayed.banner.creates == 1)
        // A page hides the banner (`setShowAds(false)`, the start page): it stays hidden.
        let hidden = Ads()
        hidden.reserve()
        hidden.ads.onAdapterReady()
        hidden.banner.load()
        hidden.ads.holdForFullScreen()
        hidden.ads.setShowAds(false)
        hidden.ads.releaseFullScreenHold()
        #expect(!hidden.ads.shown && !hidden.ads.heldForFullScreen)
    }

    // MARK: The strip (#3261, specs/issue-3246.md BA-3 to BA-9)

    @Test func BA_3_theBannerIsRequestedOnlyOnceItsStripIsReserved() {
        let run = Ads()
        run.ads.onAdapterReady()
        #expect(run.ads.wanted, "the banner wants its strip before any request")
        #expect(run.banner.creates == 0, "no request without a strip")
        run.place(Self.width, nil, covered: false)
        #expect(run.banner.creates == 0, "a slot alone is no reservation")
        run.reserve()
        #expect(run.banner.widths == [Self.width], "requested at the strip's inner width")
        #expect(!run.ads.shown, "the reserved strip stays inert while the banner loads")
        run.banner.load()
        #expect(run.ads.shown && run.ads.wanted)
    }

    @Test func BA_4_aNoFillGivesUpTheStripAndRequestsNothingMore() {
        let run = Ads()
        run.reserve()
        run.ads.onAdapterReady()
        run.banner.fail()
        #expect(!run.ads.wanted, "the shell reclaims the strip at a stable transition")
        #expect(!run.ads.shown)
        run.place(Self.width, nil, covered: false)
        run.clock.advance(60_000)
        run.reserve()
        #expect(run.banner.creates == 1, "no retry for this owner")
    }

    @Test func BA_5_aFillOrAFailureLeavesTheReservationToTheShell() {
        let run = Ads()
        run.reserve()
        run.ads.onAdapterReady()
        #expect(run.ads.wanted)
        run.banner.load()
        #expect(run.ads.wanted, "a fill changes what shows inside the strip, not the strip")
        #expect(run.ads.shown)
        #expect(run.wanted == [true])
    }

    @Test func BA_6_aCoveredBannerIsHiddenAndStaysLoadedForItsReturn() {
        let run = Ads()
        run.reserve()
        run.ads.onAdapterReady()
        run.banner.load()
        run.place(Self.width, Self.width, covered: true)
        #expect(!run.ads.shown, "hidden at once under a sheet, the menu or the keyboard")
        run.place(Self.width, nil, covered: true)
        #expect(!run.ads.shown)
        #expect(run.ads.wanted, "still wanted: the shell decides when it may return")
        run.reserve()
        #expect(run.ads.shown && run.banner.creates == 1 && run.banner.destroys == 0)
        #expect(run.tracked == ["ad_policy_exposure 0", "ad_lifecycle show", "ad_lifecycle hide", "ad_lifecycle show"])
    }

    @Test func BA_7_anOmittedBannerIsNeverRequested() {
        let run = Ads()
        run.ads.onAdapterReady()
        run.place(nil, nil, covered: false)
        run.clock.advance(60_000)
        #expect(run.banner.creates == 0 && !run.ads.shown)
    }

    @Test func BA_9_aNewStripWidthLoadsANewBannerAtThatWidth() {
        let run = Ads()
        run.reserve()
        run.ads.onAdapterReady()
        run.banner.load()
        run.reserve(600)
        #expect(!run.ads.shown, "the old width's banner does not show in the new strip")
        #expect(run.banner.destroys == 0, "kept while the request waits for the spacing")
        run.clock.advance(5_001)
        #expect(run.banner.widths == [Self.width, 600])
        #expect(run.banner.destroys == 1, "replaced at the request")
        run.banner.load()
        #expect(run.ads.shown)
    }

    @Test func BA_9_aNewOwnerStartsWithoutAStrip() {
        let run = Ads()
        run.reserve()
        run.ads.onAdapterReady()
        run.banner.load()
        run.clock.advance(6_000)
        run.ads.ownerChanged()
        #expect(run.banner.destroys == 1 && !run.ads.shown, "the old window's view goes")
        #expect(run.banner.creates == 1, "the new window's shell reserves its own strip")
        run.reserve()
        #expect(run.banner.creates == 2)
        run.banner.load()
        #expect(run.ads.shown)
    }

    @Test func BA_9_aNewOwnerForgetsTheNoFills() {
        let run = Ads()
        run.reserve()
        run.ads.onAdapterReady()
        run.banner.fail()
        run.clock.advance(6_000)
        run.ads.ownerChanged()
        run.reserve()
        #expect(run.banner.widths == [Self.width, Self.width])
    }

    /// CODEX-3266-2: a request waiting for the 5 s spacing is dropped when the window can no longer hold a banner.
    @Test func BA_7_aRequestWaitingForTheSpacingIsDroppedWhenTheStripGoes() {
        let run = Ads()
        run.reserve()
        run.ads.onAdapterReady()
        run.banner.load()
        run.reserve(600)
        run.clock.advance(1_000)
        run.place(nil, nil, covered: false)
        run.clock.advance(10_000)
        #expect(run.banner.widths == [Self.width], "the waiting request for 600 pt never ran")
        #expect(!run.ads.shown)
    }

    /// CODEX-3266-3: a no-fill at one width keeps that width from retrying, but a strip of another width requests again.
    @Test func BA_9_aNoFillAtOneWidthLetsAnotherWidthRequest() {
        let run = Ads()
        run.reserve()
        run.ads.onAdapterReady()
        run.banner.fail()
        #expect(!run.ads.wanted)
        run.place(Self.width, nil, covered: false)
        #expect(!run.ads.wanted)
        run.clock.advance(10_000)
        run.place(600, nil, covered: false)
        #expect(run.ads.wanted, "a wider window wants a strip again")
        run.reserve(600)
        #expect(run.banner.widths == [Self.width, 600])
        run.banner.load()
        #expect(run.ads.shown)
    }

    /// CODEX-3266-13: a new width more than 5 s after the last load requests at once; the old banner does not show
    /// meanwhile.
    @Test func BA_3_aNewWidthAfterTheSpacingShowsNothingUntilItsLoad() {
        let run = Ads()
        run.reserve()
        run.ads.onAdapterReady()
        run.banner.load()
        run.clock.advance(6_000)
        run.reserve(600)
        #expect(run.banner.widths == [Self.width, 600], "requested at once")
        #expect(!run.ads.shown, "the strip is inert while the new banner loads")
        run.banner.load()
        #expect(run.ads.shown)
        #expect(run.tracked == ["ad_policy_exposure 0", "ad_lifecycle show", "ad_lifecycle hide", "ad_lifecycle show"])
    }

    /// CODEX-3266-14: during a fling the shell keeps the reserved strip although the window lost its slot; a late load
    /// shows nothing until the slot is back.
    @Test func BA_5_aStripKeptWithoutASlotShowsNothing() {
        let run = Ads()
        run.reserve(550)
        run.ads.onAdapterReady()
        run.place(nil, 550, covered: false)
        run.banner.load()
        #expect(!run.ads.shown, "the window cannot hold it")
        run.reserve(550)
        #expect(run.ads.shown && run.banner.creates == 1, "the slot is back: the loaded banner shows")
    }

    /// CODEX-3266-19: a width that got a no-fill is not requested again when the window returns to it.
    @Test func BA_4_aNoFillWidthIsNotRequestedAgainAfterAnotherWidthLoaded() {
        let run = Ads()
        run.reserve()
        run.ads.onAdapterReady()
        run.banner.fail()
        run.reserve(600)
        run.clock.advance(5_001)
        #expect(run.banner.widths == [Self.width, 600])
        #expect(run.banner.destroys == 1, "the failed view is released by the next request")
        run.banner.load()
        #expect(run.ads.shown)
        run.clock.advance(6_000)
        run.reserve()
        #expect(run.banner.widths == [Self.width, 600], "the no-fill width is not requested again")
        #expect(!run.ads.shown && !run.ads.wanted && run.banner.destroys == 1)
        run.reserve(600)
        #expect(run.ads.shown, "back to its width, it shows again")
    }

    /// CODEX-3266-20: a request waiting for the spacing does not run while the strip is covered.
    @Test func BA_6_aRequestWaitingWhileCoveredDoesNotRun() {
        let run = Ads()
        run.reserve()
        run.ads.onAdapterReady()
        run.banner.load()
        run.reserve(700)
        run.place(700, 700, covered: true)
        run.clock.advance(10_000)
        #expect(run.banner.widths == [Self.width], "no request under a sheet, the keyboard or the menu")
        run.reserve(700)
        #expect(run.banner.widths == [Self.width, 700])
    }

    /// CODEX-3269-5: a sheet or full-screen ad over the app is decided in the same call: the shown banner hides at once,
    /// a request waiting for the spacing does not run under it, and a fill arriving under it does not show; the banner
    /// returns when the cover ends.
    @Test func BA_6_anAppCoverIsDecidedAtOnce() {
        let run = Ads()
        run.reserve()
        run.ads.onAdapterReady()
        run.banner.load()
        #expect(run.ads.shown)
        run.ads.setAppCovered(true)
        #expect(!run.ads.shown, "hidden in the cover's own call, before any layout update")
        run.reserve(700)
        run.clock.advance(10_000)
        #expect(run.banner.widths == [Self.width], "the spacing timer requests nothing under the cover")
        run.ads.setAppCovered(false)
        #expect(run.banner.widths == [Self.width, 700])
        run.ads.setAppCovered(true)
        run.banner.load()
        #expect(!run.ads.shown, "a fill under the cover does not show")
        #expect(run.tracked.last == "ad_lifecycle hide")
        run.ads.setAppCovered(false)
        #expect(run.ads.shown)
    }

    /// CODEX-3269-6: the adaptive height can change at the same width (an orientation change); the banner of the old
    /// size does not show in the new strip, and a new one is requested for it.
    /// CODEX-3269-12: the no-fill history is kept by width for the owner (plans/issue-3246.md "Banner decision"): a
    /// 361 pt width that got no fill is not requested again when the adaptive height at that width changes.
    @Test func BA_4_aNoFillWidthStaysUnrequestedAtAnotherHeight() {
        let run = Ads()
        run.reserve(Self.width, height: 56)
        run.ads.onAdapterReady()
        run.banner.fail()
        #expect(!run.ads.wanted)
        run.clock.advance(10_000)
        run.ads.place(slot: Strip(width: Self.width, height: 90), reserved: nil, covered: false)
        #expect(!run.ads.wanted, "the width that got no fill wants no strip at another height")
        run.reserve(Self.width, height: 90)
        run.clock.advance(10_000)
        #expect(run.banner.creates == 1, "no second request for the no-fill width")
        #expect(!run.ads.shown)
    }

    @Test func BA_9_aNewHeightAtTheSameWidthLoadsANewBanner() {
        let run = Ads()
        run.reserve(Self.width, height: 56)
        run.ads.onAdapterReady()
        run.banner.load()
        #expect(run.ads.shown)
        run.clock.advance(6_000)
        run.reserve(Self.width, height: 90)
        #expect(!run.ads.shown, "the 56 pt creative does not show in the 90 pt strip")
        #expect(run.banner.widths == [Self.width, Self.width] && run.banner.destroys == 1, "replaced by a new request")
        run.banner.load()
        #expect(run.ads.shown)
    }

    /// CODEX-3387-8: a withdrawn report starts no request, whatever decides meanwhile (the spacing, a Remote Config
    /// change), until the owner reports again, even the same strip.
    @Test func BA_3_aWithdrawnReportRequestsNothingUntilTheNextReport() {
        let run = Ads()
        run.reserve()
        run.ads.onAdapterReady()
        run.reserve(600)
        run.ads.withdrawReport()
        run.clock.advance(5_001)
        run.ads.configChanged()
        #expect(run.banner.widths == [Self.width], "nothing requested on the withdrawn report")
        run.reserve(600)
        #expect(run.banner.widths == [Self.width, 600], "the same report again requests at once")
    }

    /// CODEX-3387-8: the withdrawal decides nothing in its call; the next decision hides the banner, kept loaded, and
    /// the same report again shows it without a request.
    @Test func BA_6_aWithdrawnReportHidesAtTheNextDecisionAndTheSameReportShowsAgain() {
        let run = Ads()
        run.reserve()
        run.ads.onAdapterReady()
        run.banner.load()
        #expect(run.ads.shown)
        run.ads.withdrawReport()
        #expect(run.ads.shown && run.shown == [true], "nothing decided in the call")
        run.ads.configChanged()
        #expect(!run.ads.shown && run.ads.wanted, "hidden at the next decision, still wanted")
        run.reserve()
        #expect(run.ads.shown && run.banner.creates == 1 && run.banner.destroys == 0, "shown again, no new request")
    }

    /// An adapter that answers inside `create` decides the visibility; nothing overwrites it afterwards
    /// (CODEX-3266-21), and one that fails inside it gives the strip up once.
    @Test(arguments: [true, false])
    func BA_3_synchronousAnswersDecideTheVisibility(_ fill: Bool) {
        let clock = VirtualClock()
        let source = FakeRemoteConfig()
        source.activated[RemoteBannerConfig.appBannerEnabledKey] = "true"
        let adapter = InstantBanner(fill: fill)
        let config = RemoteBannerConfig(source: source, clock: clock)
        let ads = TwAds(adapter: adapter, config: config, clock: clock, sessionStart: 0, track: { _, _ in })
        ads.place(slot: Self.strip(Self.width), reserved: Self.strip(Self.width), covered: false)
        ads.onAdapterReady()
        #expect(ads.shown == fill && ads.wanted == fill)
        clock.advance(6_000)
        ads.place(slot: Self.strip(900), reserved: Self.strip(900), covered: false)
        #expect(adapter.widths == [Self.width, 900])
        #expect(ads.shown == fill, "the new banner's answer inside create() stands")
        clock.advance(60_000)
        ads.place(slot: Self.strip(900), reserved: Self.strip(900), covered: false)
        #expect(adapter.widths.count == 2, "nothing loops")
    }

    /// A banner that answers inside `create`.
    @MainActor final class InstantBanner: BannerAdapter {
        let fill: Bool
        var widths: [Int] = []
        init(fill: Bool) { self.fill = fill }
        func create(width: Int, onLoaded: @escaping @MainActor () -> Void,
                    onFailed: @escaping @MainActor (BannerLoadFailure) -> Void) {
            widths.append(width)
            if fill { onLoaded() } else { onFailed(.noFill) }
        }
        func destroy() {}
    }
}
