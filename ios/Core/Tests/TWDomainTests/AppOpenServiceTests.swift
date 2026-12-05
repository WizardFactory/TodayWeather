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
        f.service.onPresenting = { run.ads.holdForFullScreen() }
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
        s.shown[0].dismissed()
        run.ads.releaseFullScreenHold()
        #expect(!run.ads.shown, "released, still within the banner's delay")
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
    private static func values(chance: String, cap: String = "1") -> [String: String] {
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
        f.reader.activated(Self.values(chance: "0", cap: "5"))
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
        f.reader.activated(Self.values(chance: "0"))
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
        g.reader.activated(Self.values(chance: "0"))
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
        f.reader.activated(Self.values(chance: "100"))
        #expect(f.started == 1, "a positive chance starts a load")
        f.load()
        f.background(s)
        f.service.activated(s)
        f.turn()
        #expect(s.shown.count == 1 && f.draws == 1 && f.disk?.count == 1)
    }

    // MARK: CODEX-3349-1 (each decision reads the values activated now, not those of the last callback)

    /// The app's wiring (`AppOpenRemoteConfig.follow`) over the real `RemoteBannerConfig`, owner and allowance, on one
    /// clock. `FakeRemoteConfig` replaces its active values when an update is activated and delivers the completion
    /// when the test answers it, as Firebase replaces them first and delivers the completion to the main actor later.
    @MainActor final class Wired {
        let clock = VirtualClock()
        let source = FakeRemoteConfig()
        let config: RemoteBannerConfig
        let f: Fixture
        let scene = Scene("s")

        /// The stored activated values turn App Open on; the Ads SDK has started.
        init(chance: String = "100", cap: String = "5", holdStarts: Bool = false) {
            f = Fixture(clock: clock)
            f.holdStarts = holdStarts
            source.activated = AppOpenServiceTests.values(chance: chance, cap: cap)
            config = RemoteBannerConfig(source: source, clock: clock)
            f.reader.follow(config)
            config.load()
            f.service.sdkReady()
        }

        /// A published template is activated: the active values are replaced, and the completion's callback stays on
        /// its way until `deliver`.
        func activateHeld(_ values: [String: String]) {
            source.held = ["activate"]
            source.publish(values)
        }

        func deliver() { source.answer("activate", true) }

        /// The cold launch passed and an ad is loaded.
        func warmWithAd() {
            f.warm(scene)
            f.load()
        }

        /// A return from the background, up to 1 ms before its evaluation.
        func returnAlmostSettled() {
            f.background(scene)
            f.service.activated(scene)
            clock.advance(AppOpenService.routeSettleMs - 1)
        }
    }

    @Test("CODEX-3349-1: a chance of 0 activated 1 ms before a return's evaluation, its callback not delivered yet: no show, no charge")
    func chance0ActivatedBeforeItsCallback() {
        let w = Wired()
        w.warmWithAd()
        w.returnAlmostSettled()
        w.activateHeld(Self.values(chance: "0", cap: "5"))
        #expect(w.f.reader.current.settings.chance == 100, "the callback has not arrived: the last callback's chance is 100")
        w.clock.advance(1)
        #expect(w.scene.shown.isEmpty && w.f.disk == nil && w.f.draws == 0)
        #expect(!w.f.service.ads.hasFreshAd, "the loaded ad is discarded, as at the callback")
        w.deliver()
        #expect(w.scene.shown.isEmpty && w.f.started == 1, "the late callback changes nothing")
    }

    @Test("CODEX-3349-1, RC-15: the switch turned off 1 ms before a return's evaluation, its callback not delivered yet: no show")
    func switchOffActivatedBeforeItsCallback() {
        for off in [["tw_app_open_enabled": "false"], ["tw_banner_enabled": "false", "tw_banner_delay_seconds": "0"]] {
            let w = Wired()
            w.warmWithAd()
            w.returnAlmostSettled()
            w.activateHeld(Self.values(chance: "100", cap: "5").merging(off) { $1 })
            w.clock.advance(1)
            #expect(w.scene.shown.isEmpty && w.f.disk == nil && w.f.draws == 0, "\(off)")
            #expect(!w.f.service.ads.hasFreshAd && w.f.service.gate() == nil, "\(off)")
            w.deliver()
            #expect(w.scene.shown.isEmpty && w.f.started == 1, "\(off)")
        }
    }

    @Test("CODEX-3349-1: 100 → 0 → 100 with the callbacks not delivered: no show while 0 is active, then a new load and a show")
    func chanceBackTo100BeforeTheCallbacks() {
        let w = Wired()
        w.warmWithAd()
        w.returnAlmostSettled()
        w.activateHeld(Self.values(chance: "0", cap: "5"))
        w.clock.advance(1)
        #expect(w.scene.shown.isEmpty && w.f.draws == 0, "0 is active")
        #expect(w.f.started == 1 && !w.f.service.ads.hasFreshAd, "no request and no ad while 0 is active")
        // 100 is activated again; neither callback has arrived.
        w.activateHeld(Self.values(chance: "100", cap: "5"))
        w.returnAlmostSettled()
        w.clock.advance(1)
        #expect(w.scene.shown.isEmpty && w.f.draws == 0, "no ad was loaded at this return (AO-4)")
        #expect(w.f.started == 2, "100 is active: a new load starts")
        w.f.load()
        w.returnAlmostSettled()
        w.clock.advance(1)
        #expect(w.scene.shown.count == 1 && w.f.draws == 1 && w.f.disk?.count == 1, "the new ad shows at the next return")
        w.deliver()
        #expect(w.scene.shown.count == 1 && w.f.reader.current.settings.chance == 100)
    }

    @Test("CODEX-3349-1: a load's start, the check before the SDK call and a load's answer read the values activated now")
    func requestsReadTheActiveValues() {
        // The check right before the SDK call: 0 is active, so no SDK request starts.
        let held = Wired(holdStarts: true)
        #expect(held.f.heldStarts.count == 1)
        held.activateHeld(Self.values(chance: "0", cap: "5"))
        held.f.runHeldStarts()
        #expect(held.f.started == 0)
        // A load's answer: 0 is active, so the ad is not kept.
        let answered = Wired()
        answered.activateHeld(Self.values(chance: "0", cap: "5"))
        answered.f.load()
        #expect(!answered.f.service.ads.hasFreshAd && !answered.f.service.ads.loading)
        // A load's answer while another value changed: the ad is kept and no second request starts.
        let kept = Wired()
        kept.activateHeld(Self.values(chance: "100", cap: "3"))
        kept.f.load()
        #expect(kept.f.service.ads.hasFreshAd && !kept.f.service.ads.loading && kept.f.started == 1)
        #expect(kept.f.reader.current.settings.dailyCap == 3)
        // A load's start: the stored chance was 0 and 100 is active, so a refresh starts one load.
        let started = Wired(chance: "0")
        #expect(started.f.started == 0)
        started.activateHeld(Self.values(chance: "100", cap: "5"))
        started.f.service.refresh()
        #expect(started.f.started == 1)
        started.deliver()
        #expect(started.f.started == 1, "the late callback starts no second load")
    }

    @Test("CODEX-3349-1: nothing is read from the source before its first activation was read")
    func noReadBeforeTheFirstActivation() {
        let clock = VirtualClock()
        let source = FakeRemoteConfig()
        let f = Fixture(clock: clock)
        // Firebase is still loading its stored values: a read now would wait for them on the main thread.
        source.held = ["activated"]
        let config = RemoteBannerConfig(source: source, clock: clock)
        f.reader.follow(config)
        config.load()
        source.current = Self.values(chance: "100")
        f.service.sdkReady()
        #expect(config.activatedNow() == nil && f.reader.current == .default && f.started == 0)
        source.answer("activated", true)
        #expect(config.activatedNow() == Self.values(chance: "100") && f.started == 1)
        #expect(RemoteBannerConfig(source: nil, clock: clock).activatedNow() == nil, "no Firebase: nothing to read")
    }
}
