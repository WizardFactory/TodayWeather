import Foundation
import Testing
import TWDomain

/// App Open's one owner per process (#3260, plan "State ownership"): gates pulled at each decision, scenes registering
/// as presenters, opportunities bound to the entering scene, ends delivered per token, the privacy form as process
/// state and the deferred evaluation that lets a late route skip an entry. Case for case with the Android
/// `AppOpenServiceTest` (#3258), with the iOS scene life cycle.
@MainActor
struct AppOpenServiceTests {
    final class Ad: AppOpenCreative {}

    @MainActor final class Scene: AppOpenPresenter {
        let token: String
        var shown: [any AppOpenEvents] = []
        var log: [String] = []
        var presentThrows = false
        init(_ token: String) { self.token = token }
        func present(_ ad: any AppOpenCreative, events: any AppOpenEvents) throws {
            if presentThrows { throw CocoaError(.featureUnsupported) }
            shown.append(events)
            log.append("present")
        }
        func presenting() { log.append("presenting") }
        func ended(failed: Bool) { log.append("ended failed=\(failed)") }
    }

    @MainActor final class Fixture {
        var loads: [(loaded: @MainActor (any AppOpenCreative) -> Void, failed: @MainActor (Int) -> Void)] = []
        var consent = true
        var disk: AllowanceDay?
        var setupDone: Bool? = true
        var weatherSettled = false
        var otherFullScreen = false
        var r = 0
        var draws = 0
        let clock: VirtualClock
        /// SDK requests actually started (the adapter asked `stillWanted` and got true).
        var started = 0
        var appLog: [String] = []
        let reader = AppOpenRemoteConfig()
        let entries: AppOpenEntries
        let service: AppOpenService
        /// The adapter's moment right before the SDK call is held until `runHeldStarts`.
        var holdStarts = false
        var heldStarts: [@MainActor () -> Void] = []

        func runHeldStarts() {
            let starts = heldStarts
            heldStarts = []
            starts.forEach { $0() }
        }

        init(unitUsable: Bool = true, entries: AppOpenEntries = AppOpenEntries(), clock: VirtualClock = VirtualClock()) {
            self.entries = entries
            self.clock = clock
            var me: Fixture?
            let allowance = DailyAllowance(load: { me?.disk }, save: { me?.disk = $0; return true })
            let clock = self.clock
            service = AppOpenService(request: { wanted, loaded, failed in
                                         let start: @MainActor () -> Void = {
                                             guard wanted() else { return }
                                             me?.started += 1
                                             me?.loads.append((loaded, failed))
                                         }
                                         if me?.holdStarts == true { me?.heldStarts.append(start) } else { start() }
                                     }, allowance: allowance,
                                     entries: entries, config: reader, canRequestAds: { me?.consent ?? false },
                                     unitUsable: unitUsable, today: { 20_261_130 }, clock: { 0 },
                                     draw: { me?.draws += 1; return me?.r ?? 0 }, track: { _, _ in },
                                     setupDone: { me?.setupDone }, weatherSettledNow: { me?.weatherSettled ?? false },
                                     otherFullScreen: { me?.otherFullScreen ?? false },
                                     scheduler: clock)
            me = self
            service.onPresenting = { [unowned self] in appLog.append("hold banner") }
            service.onEnded = { [unowned self] failed in appLog.append("ended failed=\(failed)") }
        }

        /// The route settle period after an activation passes.
        func turn() {
            clock.advance(AppOpenService.routeSettleMs)
        }

        /// Remote Config turns App Open on at 100 % and the SDK starts: every gate is open.
        func open(chance: String = "100", cap: String = "1") {
            reader.activated(["tw_app_open_enabled": "true", "tw_app_open_chance": chance, "tw_app_open_daily_cap": cap])
            service.sdkReady()
        }

        func load() { loads.last?.loaded(Ad()) }

        /// The cold launch has passed in `scene`: weather was ready before any ad loaded.
        func warm(_ scene: Scene) {
            service.activated(scene)
            turn()
            service.weatherSettled()
        }

        /// Every scene resigns active and the app enters the background.
        func background(_ scenes: Scene...) {
            for scene in scenes { service.detach(scene) }
            service.appEnteredBackground()
        }
    }

    @Test("RC-14: closed gates make no request") func rc14() {
        let f = Fixture()
        f.service.sdkReady()
        #expect(f.loads.isEmpty, "the switch is off by default")
        f.reader.activated(["tw_app_open_enabled": "true"])
        #expect(f.loads.count == 1)
        let unusable = Fixture(unitUsable: false)
        unusable.open()
        #expect(unusable.loads.isEmpty)
        let noSdk = Fixture()
        noSdk.reader.activated(["tw_app_open_enabled": "true"])
        #expect(noSdk.loads.isEmpty, "no request before the Ads SDK started")
        let noConsent = Fixture()
        noConsent.consent = false
        noConsent.open()
        #expect(noConsent.loads.isEmpty)
    }

    @Test("RC-8: one activation turning all ads off and App Open on requests nothing") func rc8() {
        let f = Fixture()
        f.service.sdkReady()
        f.reader.activated(["tw_banner_enabled": "false", "tw_banner_delay_seconds": "0", "tw_app_open_enabled": "true"])
        #expect(f.loads.isEmpty && f.service.gate() == nil)
    }

    @Test("RC-15: an activation closing a gate drops the loaded ad; consent revoked too") func rc15() {
        let f = Fixture()
        f.open()
        f.load()
        #expect(f.service.ads.hasFreshAd)
        f.reader.activated(["tw_app_open_enabled": "false"])
        #expect(!f.service.ads.hasFreshAd)
        f.reader.activated(["tw_app_open_enabled": "true"])
        f.load()
        f.consent = false
        f.service.refresh()
        #expect(!f.service.ads.hasFreshAd)
        #expect(f.service.gate() == nil, "consent is read from the consent SDK at each decision")
    }

    @Test("AO-7: the privacy form drops the pending load and keeps requests off across scene changes") func ao7() {
        let f = Fixture()
        let s = Scene("s")
        f.open()
        f.warm(s)
        let pending = f.loads.last
        f.service.privacyFormChanged(open: true)
        pending?.loaded(Ad())
        #expect(!f.service.ads.hasFreshAd)
        // The scene resigns and becomes active again with the form open; another scene registers.
        f.service.detach(s)
        f.service.activated(s)
        f.service.activated(Scene("t"))
        f.turn()
        f.service.refresh()
        #expect(f.loads.count == 1, "no request while the form is open, whichever scene is in front")
        f.service.privacyFormChanged(open: false)
        #expect(f.loads.count == 2)
    }

    @Test("PR-2: a return is evaluated on the next turn and presents from the entering scene") func pr2() {
        let f = Fixture()
        let s = Scene("s")
        f.open()
        f.warm(s)
        f.load()
        f.background(s)
        f.service.activated(s)
        #expect(s.shown.isEmpty, "evaluated on the next main-actor turn")
        f.turn()
        #expect(s.shown.count == 1 && s.log == ["presenting", "present"])
        #expect(f.appLog == ["hold banner"])
        #expect(f.draws == 1)
    }

    @Test("E-8: a notification response delivered right after the activation skips the entry") func e8Late() {
        let f = Fixture()
        let s = Scene("s")
        f.open()
        f.warm(s)
        f.load()
        f.background(s)
        f.service.activated(s)
        f.service.routed(.notification)
        f.turn()
        #expect(s.shown.isEmpty && f.draws == 0)
        #expect(f.service.ads.hasFreshAd, "the ad serves a later entry")
    }

    @Test("E-8: a route at the scene's connection skips the cold entry; a late one ends a waiting cold window") func e8Cold() {
        let f = Fixture()
        let s = Scene("s")
        f.open()
        f.service.routed(.widget)
        f.service.activated(s)
        f.turn()
        f.load()
        #expect(s.shown.isEmpty && f.draws == 0)
        let g = Fixture()
        let t = Scene("t")
        g.open()
        g.service.activated(t)
        g.turn()
        #expect(g.service.ads.coldWindowOpen)
        g.service.routed(.notification)
        g.load()
        #expect(t.shown.isEmpty && g.draws == 0)
    }

    @Test("E-6, E-10: a return while a full-screen ad is presented is no opportunity") func e6() {
        let f = Fixture()
        let s = Scene("s")
        f.open(cap: "5")
        f.warm(s)
        f.load()
        f.otherFullScreen = true
        f.background(s)
        f.service.activated(s)
        f.turn()
        #expect(s.shown.isEmpty, "another full-screen ad is presented")
    }

    @Test("E-7: first-use setup still showing is no opportunity") func e7() {
        let f = Fixture()
        let s = Scene("s")
        f.open()
        f.warm(s)
        f.load()
        f.setupDone = false
        f.background(s)
        f.service.activated(s)
        f.turn()
        #expect(s.shown.isEmpty && f.draws == 0)
    }

    @Test("AO-6c: a new scene in a running app is never cold") func ao6c() {
        let f = Fixture()
        let s = Scene("s")
        f.open()
        f.warm(s)
        f.background(s)
        // A new scene session takes the entry; the ad loads after it.
        let t = Scene("t")
        f.service.activated(t)
        f.turn()
        f.load()
        #expect(t.shown.isEmpty, "a return without a loaded ad: no present call at the later load")
    }

    @Test("AO-4a: the cold opportunity is evaluated at the load, over the entering scene") func ao4a() {
        let f = Fixture()
        let s = Scene("s")
        f.open()
        f.service.activated(s)
        f.turn()
        f.load()
        #expect(s.shown.count == 1)
    }

    @Test("AO-6b: weather that settled (held or failed) before the load ends the cold opportunity") func ao6b() {
        let f = Fixture()
        let s = Scene("s")
        f.open()
        f.service.activated(s)
        f.turn()
        f.weatherSettled = true
        f.load()
        #expect(s.shown.isEmpty && f.service.ads.hasFreshAd)
    }

    @Test("The cold window ends when the entering scene resigns active or the user interacts") func coldEnds() {
        let f = Fixture()
        let s = Scene("s")
        f.open()
        f.service.activated(s)
        f.turn()
        f.service.detach(s)
        f.service.activated(s)
        f.load()
        #expect(s.shown.isEmpty)
        let g = Fixture()
        let t = Scene("t")
        g.open()
        g.service.activated(t)
        g.turn()
        g.service.interacted()
        g.load()
        #expect(t.shown.isEmpty)
    }

    @Test("E-5, E-11: a second scene activating keeps the entering scene's opportunity and never presents") func e5() {
        let f = Fixture()
        let s = Scene("s"), t = Scene("t")
        f.open()
        f.service.activated(s)
        f.service.activated(t)
        f.turn()
        f.load()
        #expect(s.shown.count == 1 && t.shown.isEmpty)
        #expect(f.draws == 1)
    }

    @Test("The entering scene leaving before its turn ends the opportunity") func leavesBeforeTurn() {
        let f = Fixture()
        let s = Scene("s")
        f.open()
        f.warm(s)
        f.load()
        f.background(s)
        f.service.activated(s)
        f.service.detach(s)
        f.turn()
        #expect(s.shown.isEmpty && f.draws == 0)
    }

    @Test("A scene that detached is not held; its missed end reaches it once by token") func tokens() {
        let f = Fixture()
        let s = Scene("s")
        f.open()
        f.service.activated(s)
        f.turn()
        f.load()
        #expect(s.shown.count == 1)
        f.background(s)
        #expect(f.service.registeredTokens.isEmpty)
        s.shown[0].dismissed()
        #expect(f.service.pendingEndTokens == ["s"])
        #expect(f.appLog == ["hold banner", "ended failed=false"], "the app-level side hears the end at once")
        // The scene comes back as a new object with the same session.
        let back = Scene("s")
        f.service.activated(back)
        #expect(back.log == ["ended failed=false"])
        #expect(f.service.pendingEndTokens.isEmpty)
        f.service.detach(back)
        f.service.activated(back)
        #expect(back.log == ["ended failed=false"], "delivered once")
    }

    @Test("Two missed ends are kept per token") func twoTokens() {
        let f = Fixture()
        let s = Scene("s"), t = Scene("t")
        f.open(cap: "5")
        f.service.activated(s)
        f.turn()
        f.load()
        f.background(s)
        s.shown[0].failedToShow()
        f.load()
        f.service.activated(t)
        f.turn()
        f.background(t)
        t.shown[0].dismissed()
        #expect(f.service.pendingEndTokens == ["s", "t"])
        f.service.activated(t)
        #expect(t.log.last == "ended failed=false")
        f.service.activated(s)
        #expect(s.log.last == "ended failed=true")
    }

    @Test("A presenter that cannot present is a presentation error: refund, weather opens") func presentFails() {
        let f = Fixture()
        let s = Scene("s")
        s.presentThrows = true
        f.open()
        f.service.activated(s)
        f.turn()
        f.load()
        #expect(f.disk == AllowanceDay(date: 20_261_130, count: 0))
        #expect(f.appLog == ["hold banner", "ended failed=true"])
        #expect(!f.service.presenting)
    }

    @Test("E-10, CODEX-3267-29: an App Open click, then its dismissal before the background: the return shows no App Open")
    func clickThenDismissThenReturn() {
        let f = Fixture()
        let s = Scene("s")
        f.open(cap: "5")
        f.service.activated(s)
        f.turn()
        f.load()
        s.shown[0].clicked()
        s.shown[0].dismissed()
        f.load()
        f.background(s)
        f.service.activated(s)
        f.turn()
        #expect(s.shown.count == 1, "the advertiser's return is a hand-off return")
        f.background(s)
        f.service.activated(s)
        f.turn()
        #expect(s.shown.count == 2, "the next ordinary return draws")
    }

    @Test("E-10, CODEX-3267-30: two clicks on one App Open: one hand-off return, then the next return draws")
    func twoClicksOnOneAd() {
        let f = Fixture()
        let s = Scene("s")
        f.open(cap: "5")
        f.service.activated(s)
        f.turn()
        f.load()
        s.shown[0].clicked()
        s.shown[0].clicked()
        s.shown[0].dismissed()
        f.load()
        f.background(s)
        f.service.activated(s)
        f.turn()
        #expect(s.shown.count == 1)
        f.background(s)
        f.service.activated(s)
        f.turn()
        #expect(s.shown.count == 2)
    }

    @Test("E-10: a click-through from App Open marks the return") func e10() {
        let f = Fixture()
        let s = Scene("s")
        f.open(cap: "5")
        f.service.activated(s)
        f.turn()
        f.load()
        s.shown[0].clicked()
        // The click leaves the app for the advertiser while the ad is presented; the user returns.
        f.background(s)
        f.service.activated(s)
        f.turn()
        #expect(s.shown.count == 1, "the return from the advertiser is no entry")
        s.shown[0].dismissed()
        f.load()
        f.background(s)
        f.service.activated(s)
        f.turn()
        #expect(s.shown.count == 2, "the click's mark was spent by that return")
    }

    @Test("RC-11: the next opportunity reads the chance activated in the running process") func rc11() {
        let f = Fixture()
        let s = Scene("s")
        f.disk = AllowanceDay(date: 20_261_130, count: 1)
        f.open(chance: "30", cap: "2")
        f.warm(s)
        f.load()
        f.r = 30
        f.background(s)
        f.service.activated(s)
        f.turn()
        #expect(s.shown.isEmpty && f.disk?.count == 1)
        f.reader.activated(["tw_app_open_enabled": "true", "tw_app_open_chance": "100", "tw_app_open_daily_cap": "2"])
        #expect(f.disk?.count == 1)
        f.background(s)
        f.service.activated(s)
        f.turn()
        #expect(s.shown.count == 1 && f.disk?.count == 2)
    }

    // MARK: Round 2 (CODEX-3267)

    @Test("CODEX-3267-2, AO-4: a return without a loaded ad ends, even when a load completes before its evaluation")
    func ao4LoadDuringSettle() {
        let f = Fixture()
        let s = Scene("s")
        f.open()
        f.warm(s)
        f.background(s)
        f.service.activated(s)
        f.load()
        f.turn()
        #expect(s.shown.isEmpty && f.draws == 0)
        #expect(f.service.ads.hasFreshAd, "the ad serves a later entry")
        f.background(s)
        f.service.activated(s)
        f.turn()
        #expect(s.shown.count == 1, "the next return had it at its entry")
    }

    @Test("CODEX-3267-2: a cold launch keeps its window: an ad loaded within the settle period is evaluated")
    func coldLoadDuringSettle() {
        let f = Fixture()
        let s = Scene("s")
        f.open()
        f.service.activated(s)
        f.load()
        f.turn()
        #expect(s.shown.count == 1)
    }

    @Test("CODEX-3267-3, PR-2: an interaction before a return's evaluation ends it") func interactionWarm() {
        let f = Fixture()
        let s = Scene("s")
        f.open()
        f.warm(s)
        f.load()
        f.background(s)
        f.service.activated(s)
        f.service.interacted()
        f.turn()
        #expect(s.shown.isEmpty && f.draws == 0 && !f.service.entryWaiting)
    }

    @Test("CODEX-3267-3, PR-1: an interaction before a cold launch's evaluation ends it, with or without an ad")
    func interactionCold() {
        for loadedFirst in [true, false] {
            let f = Fixture()
            let s = Scene("s")
            f.open()
            if loadedFirst { f.load() }
            f.service.activated(s)
            f.service.interacted()
            f.turn()
            if !loadedFirst { f.load() }
            #expect(s.shown.isEmpty && f.draws == 0, "ad loaded first: \(loadedFirst)")
        }
    }

    @Test("CODEX-3267-4, E-8: a notification route within the settle period after the activation makes a route entry")
    func routeWithinSettle() {
        for route in [EntryRoute.notification, .widget, .deepLink] {
            let f = Fixture()
            let s = Scene("s")
            f.open()
            f.warm(s)
            f.load()
            f.background(s)
            f.service.activated(s)
            #expect(f.service.entryWaiting, "evaluation pending")
            f.clock.advance(AppOpenService.routeSettleMs - 1)
            #expect(s.shown.isEmpty, "nothing before the settle period ends")
            f.service.routed(route)
            f.turn()
            #expect(s.shown.isEmpty && f.draws == 0, "\(route)")
        }
    }

    @Test("CODEX-3267-4: a route after the settle period does not undo a decision; cold and warm rules hold")
    func routeAfterSettle() {
        let f = Fixture()
        let s = Scene("s")
        f.open(cap: "5")
        f.warm(s)
        f.load()
        f.background(s)
        f.service.activated(s)
        f.turn()
        #expect(s.shown.count == 1, "presented at the end of the settle period")
        f.service.routed(.notification)
        #expect(f.service.presenting, "the presentation stands")
        // A cold launch whose window still waits for a load: a late route ends it.
        let g = Fixture()
        let t = Scene("t")
        g.open()
        g.service.activated(t)
        g.turn()
        #expect(g.service.ads.coldWindowOpen)
        g.service.routed(.deepLink)
        g.load()
        #expect(t.shown.isEmpty)
    }

    @Test("E-9, CODEX-3267-8, -22: a hand-off started while one scene was active makes any scene's return a hand-off, also after the process ended")
    func handoffIsAppLevel() {
        let mark = AppOpenEntriesTests.Mark()
        let entries = AppOpenEntries(loadMark: { mark.value }, saveMark: { mark.save($0) })
        let first = Fixture(entries: entries)
        let a = Scene("A"), b = Scene("B")
        first.service.activated(a)
        first.entries.begin(.open)
        first.service.activated(b)
        first.service.detach(b)
        first.service.detach(a)
        first.service.appEnteredBackground()
        #expect(mark.value != nil)
        // iOS ends the process; scene B is the one restored.
        let second = Fixture(entries: AppOpenEntries(loadMark: { mark.value }, saveMark: { mark.save($0) }))
        second.open()
        second.load()
        second.service.activated(Scene("B"))
        second.turn()
        #expect(second.draws == 0, "a hand-off return: no draw")
    }

    @Test("CODEX-3267-1: no SDK request starts when the switch turns off before the adapter's request runs")
    func noRequestAfterSwitchOff() {
        let f = Fixture()
        f.open()
        #expect(f.started == 1)
        f.loads.removeAll()
        let g = Fixture()
        g.holdStarts = true
        g.open()
        #expect(g.started == 0 && g.heldStarts.count == 1)
        g.reader.activated(["tw_app_open_enabled": "false"])
        g.runHeldStarts()
        #expect(g.started == 0, "the switch closed before the SDK call")
        g.reader.activated(["tw_app_open_enabled": "true", "tw_app_open_chance": "100"])
        g.runHeldStarts()
        #expect(g.started == 1, "re-enabling starts a new load")
        let h = Fixture()
        h.holdStarts = true
        h.open()
        h.consent = false
        h.runHeldStarts()
        #expect(h.started == 0, "consent revoked without a refresh: no SDK call either")
        h.consent = true
        h.service.refresh()
        h.runHeldStarts()
        #expect(h.started == 1, "the abandoned load did not block the next one")
    }

    @Test("CODEX-3267-12, RC-12: on one clock a ready App Open presents at once; the banner waits its 60 s")
    func rc12OneClock() throws {
        let run = BannerPolicyTests.Ads(policy: ["tw_banner_enabled": "true", "tw_banner_delay_seconds": "60"])
        let f = Fixture(clock: run.clock)
        f.service.holdBanner { run.ads }
        run.reserve()
        run.ads.onAdapterReady()
        run.banner.load()
        #expect(!run.ads.shown, "the banner waits for its delay")
        f.reader.activated(["tw_banner_enabled": "true", "tw_banner_delay_seconds": "60", "tw_app_open_enabled": "true",
                            "tw_app_open_chance": "100"])
        f.service.sdkReady()
        f.load()
        let s = Scene("s")
        f.service.activated(s)
        run.clock.advance(AppOpenService.routeSettleMs)
        #expect(s.shown.count == 1, "App Open at 0.5 s, not after the banner delay")
        #expect(!run.ads.shown)
        #expect(run.ads.heldForFullScreen)
        s.shown[0].dismissed()
        #expect(!run.ads.heldForFullScreen && !run.ads.shown, "#3372: released at the close, still within the banner's delay")
        run.clock.advance(60_000 - AppOpenService.routeSettleMs - 1)
        #expect(!run.ads.shown)
        run.clock.advance(1)
        #expect(run.banner.creates == 1, "#3261: requested at 60 s, into its strip")
        run.banner.load()
        #expect(run.ads.shown, "the banner at 60 s")
    }

    // MARK: Round 3 (CODEX-3267)

    @Test("CODEX-3267-15: a replacement loaded within the settle period is not the entry's ad") func replacementAd() {
        let f = Fixture()
        let s = Scene("s")
        f.open(cap: "5")
        f.warm(s)
        f.load()
        f.background(s)
        f.service.activated(s)
        // The ad the return saw is dropped (a changed ATT/TCF decision); a replacement loads before the evaluation.
        f.service.requestRuleChanged()
        f.load()
        #expect(f.service.ads.hasFreshAd)
        f.turn()
        #expect(s.shown.isEmpty && f.draws == 0, "the replacement serves a later entry")
        f.background(s)
        f.service.activated(s)
        f.turn()
        #expect(s.shown.count == 1, "the next return saw it at its entry")
    }

    @Test("CODEX-3267-16, E-6: a full-screen ad at the return excludes it, even when it closes within the settle period")
    func fullScreenAtTheReturn() {
        let f = Fixture()
        let s = Scene("s")
        f.open(cap: "5")
        f.warm(s)
        f.load()
        f.otherFullScreen = true
        f.background(s)
        f.service.activated(s)
        f.otherFullScreen = false
        f.turn()
        #expect(s.shown.isEmpty && f.draws == 0)
    }

    @Test("CODEX-3267-16, E-6: a full-screen ad that opens within the settle period is never covered")
    func fullScreenDuringSettle() {
        let f = Fixture()
        let s = Scene("s")
        f.open(cap: "5")
        f.warm(s)
        f.load()
        f.background(s)
        f.service.activated(s)
        f.otherFullScreen = true
        f.turn()
        #expect(s.shown.isEmpty && f.draws == 0)
        // A cold launch whose ad loads while a full-screen ad shows draws nothing either.
        let g = Fixture()
        let t = Scene("t")
        g.open()
        g.service.activated(t)
        g.turn()
        g.otherFullScreen = true
        g.load()
        #expect(t.shown.isEmpty && g.draws == 0)
    }

    @Test("A changed request rule replaces the loaded ad") func requestRule() {
        let f = Fixture()
        f.open()
        f.load()
        f.service.requestRuleChanged()
        #expect(!f.service.ads.hasFreshAd && f.loads.count == 2)
    }

    // MARK: #3349 (no request and no loaded ad while the activated chance is 0)

    /// An activation of the App Open keys with the switch on.
    private func values(chance: String, cap: String = "1") -> [String: String] {
        ["tw_app_open_enabled": "true", "tw_app_open_chance": chance, "tw_app_open_daily_cap": cap]
    }

    @Test("#3349: an activated chance of 0 makes no request, with every gate open and allowance left") func noRequestAtChance0() {
        let f = Fixture()
        let s = Scene("s")
        f.open(chance: "0")
        #expect(f.service.gate()?.chance == 0, "the gates are open: only the chance stops the request")
        f.warm(s)
        f.background(s)
        f.service.activated(s)
        f.turn()
        f.service.refresh()
        #expect(f.started == 0 && f.loads.isEmpty && !f.service.ads.loading)
        #expect(s.shown.isEmpty && f.draws == 0 && f.disk == nil)
    }

    @Test("#3349: an activation changing the chance to 0 drops the loaded ad; the next return shows nothing")
    func chanceTo0DropsTheAd() {
        let f = Fixture()
        let s = Scene("s")
        f.open(cap: "5")
        f.warm(s)
        f.load()
        #expect(f.service.ads.hasFreshAd)
        f.reader.activated(values(chance: "0", cap: "5"))
        #expect(!f.service.ads.hasFreshAd)
        f.background(s)
        f.service.activated(s)
        f.turn()
        #expect(s.shown.isEmpty && f.draws == 0 && f.disk == nil)
        #expect(f.started == 1, "no new request while the chance is 0")
    }

    @Test("#3349: a load in flight when the chance changes to 0 is dropped, before the SDK call or at its answer")
    func inFlightAtChance0() throws {
        let f = Fixture()
        let s = Scene("s")
        f.open()
        f.warm(s)
        let pending = try #require(f.loads.last)
        f.reader.activated(values(chance: "0"))
        #expect(!f.service.ads.loading)
        pending.loaded(Ad())
        #expect(!f.service.ads.hasFreshAd, "the answer is discarded")
        f.background(s)
        f.service.activated(s)
        f.turn()
        #expect(s.shown.isEmpty && f.draws == 0)
        // The adapter has not started the SDK's request yet: none starts.
        let g = Fixture()
        g.holdStarts = true
        g.open()
        #expect(g.heldStarts.count == 1)
        g.reader.activated(values(chance: "0"))
        g.runHeldStarts()
        #expect(g.started == 0, "the chance became 0 before the SDK call")
    }

    @Test("#3349: an activation changing the chance from 0 to 100 starts a load, and the next return shows")
    func chanceReturns() {
        let f = Fixture()
        let s = Scene("s")
        f.open(chance: "0")
        f.warm(s)
        #expect(f.started == 0)
        f.reader.activated(values(chance: "100"))
        #expect(f.started == 1, "a positive chance starts a load")
        f.load()
        f.background(s)
        f.service.activated(s)
        f.turn()
        #expect(s.shown.count == 1 && f.draws == 1 && f.disk?.count == 1)
    }

    /// The app's wiring (`Monetization.startAdsIfShown`) over the real `RemoteBannerConfig` and the repo's
    /// `FakeRemoteConfig` on one clock. Each Realtime update is activated and its completion callback delivered at once:
    /// the owner acts on the values of the last delivered callback.
    @Test("#3349: a Realtime update of the chance alone, activated and delivered, drops the ad and a load's late answer; 100 loads and shows")
    func chanceThroughRealtimeUpdates() throws {
        let clock = VirtualClock()
        let source = FakeRemoteConfig()
        let f = Fixture(clock: clock)
        let s = Scene("s")
        source.activated = values(chance: "100", cap: "5")
        let config = RemoteBannerConfig(source: source, clock: clock)
        config.onActivated = { [reader = f.reader] values in reader.activated(values) }
        config.load()
        f.service.sdkReady()
        f.warm(s)
        f.load()
        // A return; chance 0 is activated and delivered 1 ms before its evaluation.
        f.background(s)
        f.service.activated(s)
        clock.advance(AppOpenService.routeSettleMs - 1)
        source.publish(["tw_app_open_chance": "0"])
        #expect(!f.service.ads.hasFreshAd, "the loaded ad is discarded at the callback")
        clock.advance(1)
        #expect(s.shown.isEmpty && f.draws == 0 && f.disk == nil)
        #expect(f.started == 1, "no request while the chance is 0")
        // 100 again starts a load; 0 delivered while it is in flight drops its late answer.
        source.publish(["tw_app_open_chance": "100"])
        #expect(f.started == 2)
        let pending = try #require(f.loads.last)
        source.publish(["tw_app_open_chance": "0"])
        pending.loaded(Ad())
        #expect(!f.service.ads.hasFreshAd && !f.service.ads.loading)
        // 100 again: a new load, and the next return shows it.
        source.publish(["tw_app_open_chance": "100"])
        #expect(f.started == 3)
        f.load()
        f.background(s)
        f.service.activated(s)
        clock.advance(AppOpenService.routeSettleMs)
        #expect(s.shown.count == 1 && f.draws == 1 && f.disk?.count == 1)
    }

    // MARK: #3372 (PR-4: the banner returns when the presentation ends)

    /// The owner over the app's one banner (`TwAds`), bound as the app binds them (`AppOpenService.holdBanner`), on one
    /// clock: the banner is loaded and shows in its reserved strip, the cold launch has passed and an App Open ad is
    /// loaded.
    @MainActor final class WithBanner {
        let run = BannerPolicyTests.Ads()
        let f: Fixture
        let scene = Scene("s")

        init() {
            f = Fixture(clock: run.clock)
            f.service.holdBanner { [run] in run.ads }
            run.reserve()
            run.ads.onAdapterReady()
            run.banner.load()
            f.open(cap: "5")
            f.warm(scene)
            f.load()
        }

        /// Every scene goes to the background, then `scene` returns and its entry is evaluated.
        func returnFromBackground() {
            f.background(scene)
            f.service.activated(scene)
            f.turn()
        }

        /// The banner's `ad_lifecycle` actions so far.
        var bannerActions: [String] { run.tracked.filter { $0.hasPrefix("ad_lifecycle") }.map { String($0.dropFirst(13)) } }
    }

    @Test("PR-4, #3372: the banner is hidden while App Open is presented and returns at its close, with no interaction")
    func theBannerReturnsAtTheClose() {
        let w = WithBanner()
        #expect(w.run.ads.shown)
        w.returnFromBackground()
        #expect(w.scene.shown.count == 1 && w.f.service.presenting)
        #expect(!w.run.ads.shown && w.run.ads.heldForFullScreen, "hidden from the reservation")
        w.scene.shown[0].showed()
        w.scene.shown[0].impression()
        #expect(!w.run.ads.shown, "hidden while the ad shows")
        w.scene.shown[0].dismissed()
        #expect(w.run.ads.shown && !w.run.ads.heldForFullScreen, "back at the close: no touch, scroll or tab change")
        #expect(w.run.banner.creates == 1 && w.run.banner.destroys == 0, "the same loaded banner; no new request")
        #expect(w.bannerActions == ["show", "hide", "show"])
    }

    @Test("PR-4, #3372: a presentation that fails to show ends the hold, as before")
    func aFailedPresentationReturnsTheBanner() {
        // The presenter cannot present: the hold ends in the same call.
        let thrown = WithBanner()
        thrown.scene.presentThrows = true
        thrown.returnFromBackground()
        #expect(!thrown.f.service.presenting && thrown.scene.shown.isEmpty)
        #expect(thrown.run.ads.shown && !thrown.run.ads.heldForFullScreen)
        // The SDK reports the failure after the present call.
        let reported = WithBanner()
        reported.returnFromBackground()
        #expect(!reported.run.ads.shown)
        reported.scene.shown[0].failedToShow()
        #expect(reported.run.ads.shown && !reported.run.ads.heldForFullScreen)
        #expect(reported.f.disk?.count == 0, "refunded")
    }

    @Test("PR-4, #3372: an ad closed after its scene left the foreground ends the hold at once; the hold never outlives the presentation")
    func theCloseAfterTheSceneLeft() {
        let w = WithBanner()
        w.returnFromBackground()
        #expect(w.run.ads.heldForFullScreen)
        // The scene resigns active and the app goes to the background with the ad up; the SDK then reports the close.
        w.f.background(w.scene)
        #expect(w.run.ads.heldForFullScreen, "still presented")
        w.scene.shown[0].dismissed()
        #expect(!w.run.ads.heldForFullScreen && w.run.ads.shown, "no presenter is registered: the app-level side still ends the hold")
        #expect(w.f.service.pendingEndTokens == ["s"], "the scene hears its end when its session returns")
        // The session's scene returns as a new object: nothing is held again.
        let back = Scene("s")
        w.f.service.activated(back)
        w.f.turn()
        #expect(back.log.first == "ended failed=false" && !w.run.ads.heldForFullScreen)
    }

    @Test("PR-4, #3372: with several scenes the app's one banner is held by the presentation over the scene that returns first, until that presentation's own end")
    func severalScenes() {
        let w = WithBanner()
        let other = Scene("t")
        w.f.service.activated(other)
        #expect(w.f.service.registeredTokens == ["s", "t"])
        // Both scenes resign and the app enters the background; the second scene is the first to return.
        w.f.background(w.scene, other)
        #expect(w.f.service.registeredTokens.isEmpty && w.run.ads.shown)
        w.f.service.activated(other)
        w.f.turn()
        #expect(other.shown.count == 1 && w.scene.shown.isEmpty, "the entering scene presents")
        #expect(!w.run.ads.shown && w.run.ads.heldForFullScreen, "the one banner is held for it")
        // The first scene returning, reporting an interaction and resigning while the ad shows over the other scene
        // presents nothing and changes nothing.
        w.f.service.activated(w.scene)
        w.f.turn()
        w.f.service.interacted()
        w.f.service.detach(w.scene)
        #expect(w.scene.shown.isEmpty && w.scene.log.isEmpty && w.f.draws == 1)
        #expect(!w.run.ads.shown && w.run.ads.heldForFullScreen && w.f.service.presenting)
        other.shown[0].dismissed()
        #expect(w.run.ads.shown && !w.run.ads.heldForFullScreen, "back at the entering scene's dismissal")
        #expect(other.log == ["presenting", "present", "ended failed=false"])
    }

    @Test("#3349 with PR-4, #3372: a chance changed to 0 while the ad is presented leaves the presentation and its hold; the close returns the banner and loads no ad")
    func chanceTo0WhilePresented() {
        let w = WithBanner()
        w.returnFromBackground()
        #expect(w.f.service.presenting && w.run.ads.heldForFullScreen && w.f.started == 1)
        w.f.reader.activated(values(chance: "0", cap: "5"))
        #expect(w.f.service.presenting && w.run.ads.heldForFullScreen && !w.run.ads.shown, "the shown ad stays, and so does its hold")
        w.scene.shown[0].impression()
        w.scene.shown[0].dismissed()
        #expect(w.run.ads.shown && !w.run.ads.heldForFullScreen, "the close ends the hold at any chance")
        #expect(w.f.started == 1 && !w.f.service.ads.loading && !w.f.service.ads.hasFreshAd, "no ad is preloaded at a chance of 0")
        #expect(w.f.disk?.count == 1, "the shown ad stays charged")
        // A return at a chance of 0 presents nothing and holds nothing.
        w.returnFromBackground()
        #expect(w.scene.shown.count == 1 && w.run.ads.shown && !w.run.ads.heldForFullScreen && w.f.started == 1)
        // The chance is positive again: an ad loads, and the next return presents and holds until its own close.
        w.f.reader.activated(values(chance: "100", cap: "5"))
        #expect(w.f.started == 2)
        w.f.load()
        w.returnFromBackground()
        #expect(w.scene.shown.count == 2 && !w.run.ads.shown && w.run.ads.heldForFullScreen)
        w.scene.shown[1].dismissed()
        #expect(w.run.ads.shown && !w.run.ads.heldForFullScreen)
    }

    @Test("PR-4, #3372: the end of the presentation forces nothing: a banner that is covered, switched off or without its strip stays hidden")
    func theEndForcesNoShow() {
        // Something covers the strip at the close (a dialog, the keyboard): hidden until it goes.
        let covered = WithBanner()
        covered.returnFromBackground()
        covered.run.place(BannerPolicyTests.width, BannerPolicyTests.width, covered: true)
        covered.scene.shown[0].dismissed()
        #expect(!covered.run.ads.heldForFullScreen && !covered.run.ads.shown)
        covered.run.place(BannerPolicyTests.width, BannerPolicyTests.width, covered: false)
        #expect(covered.run.ads.shown)
        // The banner's switch turned off while the ad showed: destroyed, and not requested at the close.
        let off = WithBanner()
        off.returnFromBackground()
        off.run.source.publish(["tw_app_banner_enabled": "false"])
        off.scene.shown[0].dismissed()
        #expect(!off.run.ads.shown && !off.run.ads.wanted && off.run.banner.creates == 1 && off.run.banner.destroys == 1)
        // The shell released the strip while the banner was held: the close makes it wanted again, and it shows once
        // the strip is reserved again, without a new request.
        let released = WithBanner()
        released.returnFromBackground()
        #expect(!released.run.ads.wanted)
        released.run.place(BannerPolicyTests.width, nil, covered: false)
        released.scene.shown[0].dismissed()
        #expect(released.run.ads.wanted && !released.run.ads.shown, "it wants its strip; nothing shows without one")
        released.run.reserve()
        #expect(released.run.ads.shown && released.run.banner.creates == 1)
    }

    @Test("PR-4, #3372: before the ads started there is no banner to hold: a presentation and its end change nothing")
    func noBannerYet() {
        let f = Fixture()
        let s = Scene("s")
        f.service.holdBanner { nil }
        f.open()
        f.warm(s)
        f.load()
        f.background(s)
        f.service.activated(s)
        f.turn()
        #expect(s.shown.count == 1)
        s.shown[0].dismissed()
        #expect(!f.service.presenting && s.log == ["presenting", "present", "ended failed=false"])
    }

    // MARK: #3389 (per-scene presentation reporting)

    @MainActor private final class PresentationSpy: FullScreenPresentationListener {
        let name: String
        let log: ([String]) -> Void
        var events: [String] = []

        init(_ name: String, log: @escaping ([String]) -> Void = { _ in }) {
            self.name = name
            self.log = log
        }

        func presentationStarted() {
            events.append("started")
            log(["\(name):started"])
        }

        func presentationEnded() {
            events.append("ended")
            log(["\(name):ended"])
        }
    }

    @Test("PR-3, #3389: presentation(for:) reports presentedToken synchronously only to the covered scene, before the app-level banner hold")
    func perScenePresentationReportsOnlyCoveredScene() {
        let f = Fixture()
        let a = Scene("scene-a"), b = Scene("scene-b")
        var order: [String] = []
        f.service.onPresenting = { order.append("app:presenting") }
        f.service.onEnded = { failed in order.append("app:ended(\(failed))") }
        let presA = f.service.presentation(for: "scene-a")
        let presB = f.service.presentation(for: "scene-b")
        #expect(f.service.presentation(for: "scene-a") === presA, "same live handle returned for the same scene token")
        let spyA = PresentationSpy("A") { order.append(contentsOf: $0) }
        let spyB = PresentationSpy("B") { order.append(contentsOf: $0) }
        presA.addListener(spyA)
        presB.addListener(spyB)
        #expect(f.service.listenedTokens == 2)
        #expect(f.service.presentedToken == nil && !presA.presenting && !presB.presenting)

        f.open(cap: "5")
        f.warm(a)
        f.load()
        f.background(a)
        f.service.activated(a)
        f.turn()
        #expect(f.service.presentedToken == "scene-a")
        #expect(presA.presenting && !presB.presenting)
        #expect(spyA.events == ["started"] && spyB.events.isEmpty)
        #expect(order == ["A:started", "app:presenting"], "covered scene hears start before the app-level hold")

        a.shown[0].dismissed()
        #expect(f.service.presentedToken == nil && !presA.presenting && !presB.presenting)
        #expect(spyA.events == ["started", "ended"] && spyB.events.isEmpty)
        #expect(order == ["A:started", "app:presenting", "A:ended", "app:ended(false)"])

        // Presenting on scene B notifies only B; scene A hears nothing.
        f.load()
        f.background(a)
        f.service.activated(b)
        f.turn()
        #expect(f.service.presentedToken == "scene-b")
        #expect(!presA.presenting && presB.presenting)
        #expect(spyA.events == ["started", "ended"] && spyB.events == ["started"])
        b.shown[0].dismissed()
        #expect(f.service.presentedToken == nil && !presB.presenting)
        #expect(spyB.events == ["started", "ended"])

        presA.removeListener(spyA)
        presB.removeListener(spyB)
        #expect(f.service.listenedTokens == 0)
    }

    @Test("PR-3, #3389: presentationEnded reaches the covered scene even after its presenter detached or when present throws")
    func perScenePresentationEndsOnDetachAndFailure() {
        let f = Fixture()
        let a = Scene("scene-a")
        let presA = f.service.presentation(for: "scene-a")
        let spyA = PresentationSpy("A")
        presA.addListener(spyA)
        f.open(cap: "5")
        f.warm(a)
        f.load()

        // Detached before dismissal: presentationEnded still reaches the scene's strip listener synchronously.
        f.background(a)
        f.service.activated(a)
        f.turn()
        f.background(a)
        #expect(presA.presenting && f.service.presentedToken == "scene-a")
        a.shown[0].dismissed()
        #expect(!presA.presenting && f.service.presentedToken == nil)
        #expect(spyA.events == ["started", "ended"])

        // Synchronous present failure: started then ended in the same call.
        f.load()
        a.presentThrows = true
        f.service.activated(a)
        f.turn()
        #expect(!presA.presenting && f.service.presentedToken == nil)
        #expect(spyA.events == ["started", "ended", "started", "ended"])
        presA.removeListener(spyA)
    }

    @Test("#3376, #3389: disconnecting the presenting scene notifies its presentation listener and leaves other scenes untouched")
    func disconnectingPresentingSceneNotifiesPresentationListener() {
        let f = Fixture()
        let a = Scene("scene-a")
        let presA = f.service.presentation(for: "scene-a")
        let presB = f.service.presentation(for: "scene-b")
        let spyA = PresentationSpy("A")
        let spyB = PresentationSpy("B")
        presA.addListener(spyA)
        presB.addListener(spyB)
        f.open(cap: "5")
        f.warm(a)
        f.load()
        f.background(a)
        f.service.activated(a)
        f.turn()
        #expect(presA.presenting && f.service.presentedToken == "scene-a" && spyA.events == ["started"])

        f.service.sceneDisconnected(token: "scene-a")
        #expect(!presA.presenting && !presB.presenting && f.service.presentedToken == nil)
        #expect(spyA.events == ["started", "ended"] && spyB.events.isEmpty)
        presA.removeListener(spyA)
        presB.removeListener(spyB)
        #expect(f.service.listenedTokens == 0)
    }

    // MARK: #3376 (presenting scene disconnects without SDK dismissal)

    @Test("#3376: disconnecting the presenting scene ends presenting, releases the banner hold, keeps the charge, ignores late SDK callbacks, and allows a later App Open")
    func disconnectingPresentingSceneEndsPresentationAndReleasesBanner() {
        let w = WithBanner()
        let other = Scene("t")
        w.f.service.activated(other)
        w.f.background(w.scene, other)
        // Second scene returns first and presents an App Open ad.
        w.f.service.activated(other)
        w.f.turn()
        #expect(other.shown.count == 1 && w.f.service.presenting)
        #expect(!w.run.ads.shown && w.run.ads.heldForFullScreen)
        #expect(w.f.disk == AllowanceDay(date: 20_261_130, count: 1))
        // First scene is active in another iPad window while the second scene shows the ad.
        w.f.service.activated(w.scene)
        #expect(w.f.service.presenting && w.run.ads.heldForFullScreen)

        // Second scene resigns and disconnects without the SDK reporting dismissal (neither before nor after impression).
        let loadsBefore = w.f.loads.count
        w.f.service.detach(other)
        w.f.service.sceneDisconnected(token: other.token)
        #expect(!w.f.service.presenting, "presenting cleared when the presenting scene disconnects")
        #expect(!w.run.ads.heldForFullScreen && w.run.ads.shown, "remaining window's banner returns immediately")
        #expect(w.f.service.pendingEndTokens.isEmpty, "no stale pending end kept for a disconnected scene")
        #expect(w.f.disk == AllowanceDay(date: 20_261_130, count: 1), "charge kept (AL-10, AL-12)")
        #expect(w.f.loads.count == loadsBefore + 1, "next ad preloads")

        // Late SDK callbacks for the disconnected scene's ad are ignored.
        other.shown[0].impression()
        other.shown[0].clicked()
        other.shown[0].failedToShow()
        other.shown[0].dismissed()
        #expect(w.f.disk == AllowanceDay(date: 20_261_130, count: 1))
        #expect(w.f.service.pendingEndTokens.isEmpty)

        // A later eligible return in the remaining window shows the next App Open ad.
        w.f.load()
        w.returnFromBackground()
        #expect(w.scene.shown.count == 1 && w.f.service.presenting)
        #expect(w.run.ads.heldForFullScreen && !w.run.ads.shown)
        #expect(w.f.disk == AllowanceDay(date: 20_261_130, count: 2))
        w.scene.shown[0].dismissed()
        #expect(!w.f.service.presenting && !w.run.ads.heldForFullScreen && w.run.ads.shown)
    }

    @Test("#3376: disconnecting the presenting scene without a prior detach still cleans up presenter, presenting, and banner hold")
    func disconnectingPresentingSceneWithoutPriorDetach() {
        let w = WithBanner()
        w.returnFromBackground()
        #expect(w.f.service.presenting && w.run.ads.heldForFullScreen)
        #expect(w.f.service.registeredTokens == ["s"])

        w.f.service.sceneDisconnected(token: "s")
        #expect(!w.f.service.presenting)
        #expect(!w.run.ads.heldForFullScreen && w.run.ads.shown)
        #expect(w.f.service.registeredTokens.isEmpty)
        #expect(w.f.service.pendingEndTokens.isEmpty)
        #expect(w.f.disk == AllowanceDay(date: 20_261_130, count: 1))
    }

    @Test("#3376: disconnecting a non-presenting scene does NOT end another scene's active presentation")
    func disconnectingNonPresentingSceneKeepsOtherPresentation() {
        let w = WithBanner()
        let other = Scene("t")
        w.f.service.activated(other)
        w.f.background(w.scene, other)
        w.f.service.activated(other)
        w.f.turn()
        #expect(other.shown.count == 1 && w.f.service.presenting && w.run.ads.heldForFullScreen)
        w.f.service.activated(w.scene)

        // Disconnecting the non-presenting scene ("s") must leave "t"'s presentation and banner hold intact.
        w.f.service.detach(w.scene)
        w.f.service.sceneDisconnected(token: w.scene.token)
        #expect(w.f.service.presenting, "other scene's presentation continues")
        #expect(w.run.ads.heldForFullScreen && !w.run.ads.shown, "banner hold remains until presenting scene ends")
        #expect(w.f.service.registeredTokens == ["t"])

        // When the presenting scene's SDK dismissal arrives, it ends normally.
        other.shown[0].dismissed()
        #expect(!w.f.service.presenting && !w.run.ads.heldForFullScreen && w.run.ads.shown)
        #expect(other.log == ["presenting", "present", "ended failed=false"])
    }

    @Test("#3376: disconnecting a scene with a waiting entry or open cold window cancels only that scene's opportunity")
    func disconnectingSceneCancelsWaitingEntryAndColdWindow() {
        // Waiting entry during routeSettleMs
        let f = Fixture()
        let s = Scene("s")
        f.open()
        f.warm(s)
        f.load()
        f.background(s)
        f.service.activated(s)
        #expect(f.service.entryWaiting)
        f.service.sceneDisconnected(token: "s")
        #expect(!f.service.entryWaiting && f.service.registeredTokens.isEmpty)
        f.turn()
        #expect(s.shown.isEmpty && f.draws == 0)

        // Open cold window waiting for an ad load
        let g = Fixture()
        let t = Scene("t")
        g.open()
        g.service.activated(t)
        g.turn()
        #expect(g.service.ads.coldWindowOpen)
        g.service.sceneDisconnected(token: "t")
        #expect(!g.service.ads.coldWindowOpen && g.service.registeredTokens.isEmpty)
        g.load()
        #expect(t.shown.isEmpty && g.draws == 0 && g.service.ads.hasFreshAd)
    }

    @Test("#3376: disconnecting the presenting scene with cap 1 keeps the charge before and after impression, preventing a second show today")
    func disconnectingPresentingSceneRespectsDailyCap() {
        for impressed in [false, true] {
            let f = Fixture()
            let s = Scene("s"), t = Scene("t")
            f.open(cap: "1")
            f.warm(s)
            f.load()
            f.background(s)
            f.service.activated(t)
            f.turn()
            #expect(t.shown.count == 1 && f.service.presenting)
            if impressed { t.shown[0].impression() }
            f.service.detach(t)
            f.service.sceneDisconnected(token: t.token)
            #expect(!f.service.presenting && f.disk == AllowanceDay(date: 20_261_130, count: 1), "impressed=\(impressed)")
            // Returning in the remaining scene on the same day draws nothing because cap 1 is already spent.
            f.background(s)
            f.service.activated(s)
            f.turn()
            #expect(s.shown.isEmpty && f.draws == 1, "impressed=\(impressed)")
        }
    }
}
