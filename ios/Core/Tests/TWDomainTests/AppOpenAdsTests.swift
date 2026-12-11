import Foundation
import Testing
import TWDomain

/// The App Open coordinator (#3260, specs/issue-3246.md "App Open") with doubles at the SDK boundary: loads, the clock,
/// the date, the draw, the stored allowance and the presenting scene are all the test's. Case for case with the
/// Android `AppOpenAdsTest` (#3258).
@MainActor
struct AppOpenAdsTests {
    final class Ad: AppOpenCreative {}

    struct Load {
        let loaded: @MainActor (any AppOpenCreative) -> Void
        let failed: @MainActor (Int) -> Void
    }

    struct Shown {
        let ad: any AppOpenCreative
        let events: any AppOpenEvents
    }

    static let dayA = 20_261_130
    let a = 20_261_130
    let b = 20_261_201

    @MainActor final class Fixture {
        var settings: AppOpenSettings
        var loads: [Load] = []
        /// Loads whose SDK request has not started yet (`deferStart`).
        var deferStart = false
        var held: [(wanted: @MainActor () -> Bool, load: Load)] = []
        var presented: [Shown] = []
        var events: [(String, [String: AnalyticsValue])] = []
        var listened: [String] = []
        var disk: AllowanceDay?
        var failWrites = false
        var writes: [AllowanceDay?] = []
        /// What the disk held when the present call came.
        var diskAtPresent: [AllowanceDay?] = []
        var today = AppOpenAdsTests.dayA
        var clock: Int64 = 0
        var r = 0
        var draws = 0
        var setupDone = true
        var weatherSettled = false
        var presentThrows = false
        /// Consent, the Ads SDK start, no privacy form and the all-ads switch, as the owner's gate reads them.
        var allowed = false
        let unitUsable: Bool
        private var entered = false
        lazy var allowance = DailyAllowance(load: { [unowned self] in disk }, save: { [unowned self] day in
            if failWrites { return false }
            disk = day
            writes.append(day)
            return true
        })
        lazy var ads: AppOpenAds = {
            let ads = AppOpenAds(request: { [unowned self] wanted, loaded, failed in
                                     // The SDK adapter asks right before its request; `deferStart` holds that moment.
                                     if deferStart { return held.append((wanted, Load(loaded: loaded, failed: failed))) }
                                     guard wanted() else { return }
                                     loads.append(Load(loaded: loaded, failed: failed))
                                 },
                                 gate: { [unowned self] in allowed && unitUsable && settings.enabled ? settings : nil },
                                 allowance: allowance, today: { [unowned self] in today }, clock: { [unowned self] in clock },
                                 draw: { [unowned self] in draws += 1; return r },
                                 track: { [unowned self] name, params in events.append((name, params)) },
                                 setupDone: { [unowned self] in setupDone }, weatherSettledNow: { [unowned self] in weatherSettled })
            ads.onPresenting = { [unowned self] in listened.append("presenting") }
            ads.onEnded = { [unowned self] failed in listened.append("ended failed=\(failed)") }
            ads.onClickedThrough = { [unowned self] in listened.append("clicked") }
            ads.attach { [unowned self] ad, events in
                diskAtPresent.append(disk)
                if presentThrows { throw CocoaError(.featureUnsupported) }
                presented.append(Shown(ad: ad, events: events))
            }
            return ads
        }()

        init(settings: AppOpenSettings = AppOpenSettings(enabled: true, chance: 100, dailyCap: 1), stored: AllowanceDay? = nil,
             unitUsable: Bool = true) {
            self.settings = settings
            disk = stored
            self.unitUsable = unitUsable
            _ = ads
        }

        /// A gate changed: the coordinator reads them again.
        func allow(_ allowed: Bool) {
            self.allowed = allowed
            ads.refresh()
        }

        /// An entry; the fixture's first is the process's first, the cold launch.
        func enter(_ opportunity: Bool) {
            let cold = !entered
            entered = true
            ads.entry(opportunity: opportunity, cold: cold)
        }

        var lifecycle: [String] {
            events.filter { $0.0 == "ad_lifecycle" }.compactMap { if case .text(let action)? = $0.1["action"] { action } else { nil } }
        }

        /// Consent, the all-ads switch and the privacy form allow, and a loaded ad is ready.
        @discardableResult func ready() -> Ad {
            allow(true)
            let ad = Ad()
            loads.last?.loaded(ad)
            return ad
        }

        /// A warm app: the cold launch has passed (weather was ready before any ad loaded).
        @discardableResult func warm() -> Fixture {
            enter(true)
            ads.weatherSettled()
            return self
        }
    }

    @Test("RC-14: the switch off makes no request") func rc14() {
        let f = Fixture(settings: AppOpenSettings(enabled: false, chance: 100, dailyCap: 1))
        f.allow(true)
        f.warm().enter(true)
        #expect(f.loads.isEmpty && f.events.isEmpty)
    }

    @Test("RC-8: the all-ads gate or consent closed makes no request") func rc8() {
        let f = Fixture()
        f.allow(false)
        f.warm().enter(true)
        #expect(f.loads.isEmpty)
    }

    @Test("An unusable unit makes no request") func unusableUnit() {
        let f = Fixture(unitUsable: false)
        f.allow(true)
        f.warm().enter(true)
        #expect(f.loads.isEmpty)
    }

    @Test("RC-15: a loaded ad is discarded when consent or a switch turns off, and never shown later") func rc15() {
        let f = Fixture().warm()
        let discarded = f.ready()
        f.allow(false)
        f.allow(true)
        #expect(f.loads.count == 2, "re-enabling starts a new load")
        f.enter(true)
        #expect(f.presented.isEmpty, "no ad held: the discarded one is never shown")
        let fresh = Ad()
        f.loads.last?.loaded(fresh)
        f.enter(true)
        #expect(f.presented.count == 1 && f.presented[0].ad === fresh && f.presented[0].ad !== discarded)
    }

    @Test("RC-11: values activated in the running process apply at the next opportunity") func rc11() {
        let f = Fixture(settings: AppOpenSettings(enabled: true, chance: 30, dailyCap: 2), stored: AllowanceDay(date: a, count: 1)).warm()
        f.ready()
        f.r = 30
        f.enter(true)
        #expect(f.presented.isEmpty && f.disk == AllowanceDay(date: a, count: 1))
        f.settings.chance = 100
        #expect(f.disk == AllowanceDay(date: a, count: 1), "count stays 1 after the activation")
        f.enter(true)
        #expect(f.presented.count == 1 && f.disk == AllowanceDay(date: a, count: 2))
    }

    @Test("AO-1, AO-2, AO-3: the draw decides") func draw() {
        // AO-1 since #3349: at chance 0 no ad is requested or held, so the opportunity stops at "no loaded ad" before
        // the draw; the draw against a chance of 0 itself is `AppOpenPolicyTests.ao1`.
        for (chance, r, shown, draws) in [(0, 0, false, 0), (100, 99, true, 1), (30, 29, true, 1), (30, 30, false, 1)] {
            let f = Fixture(settings: AppOpenSettings(enabled: true, chance: chance, dailyCap: 1)).warm()
            f.ready()
            f.r = r
            f.enter(true)
            #expect((f.presented.count == 1) == shown, "chance \(chance) r \(r)")
            #expect(f.draws == draws, "chance \(chance) r \(r)")
        }
    }

    @Test("AO-4: a return without a loaded ad keeps weather; a later load waits for a later opportunity") func ao4() {
        let f = Fixture().warm()
        f.allow(true)
        f.enter(true)
        #expect(f.presented.isEmpty && f.draws == 0)
        f.loads.last?.loaded(Ad())
        #expect(f.presented.isEmpty, "a load completing after the entry shows nothing")
        f.enter(true)
        #expect(f.presented.count == 1)
    }

    @Test("AO-4a, PR-1: a cold-launch load before weather is ready is evaluated at the load") func ao4a() {
        let f = Fixture()
        f.allow(true)
        f.enter(true)
        #expect(f.presented.isEmpty && f.ads.coldWindowOpen)
        f.loads.last?.loaded(Ad())
        #expect(f.presented.count == 1 && f.draws == 1)
    }

    @Test("PR-1: a cold-launch ad loaded before the entry covers the loading surface") func pr1() {
        let f = Fixture()
        f.ready()
        f.enter(true)
        #expect(f.presented.count == 1)
    }

    @Test("AO-5: an expired ad is discarded and reloaded; this opportunity is skipped") func ao5() {
        let f = Fixture().warm()
        f.ready()
        f.clock += AppOpenPolicy.maxAgeMs
        let before = f.loads.count
        f.enter(true)
        #expect(f.presented.isEmpty && f.draws == 0)
        #expect(f.loads.count == before + 1, "reloaded when eligible")
        f.loads.last?.loaded(Ad())
        #expect(f.presented.isEmpty)
    }

    @Test("AO-6: weather ready before the load ends the cold opportunity") func ao6() {
        let f = Fixture()
        f.allow(true)
        f.enter(true)
        f.ads.weatherSettled()
        f.loads.last?.loaded(Ad())
        #expect(f.presented.isEmpty && f.draws == 0)
        #expect(f.ads.hasFreshAd, "the ad serves a later opportunity")
        f.enter(true)
        #expect(f.presented.count == 1)
    }

    @Test("AO-6a: cached weather ready, then a load, then the first frame: no present call") func ao6a() {
        let f = Fixture()
        f.allow(true)
        f.enter(true)
        // Weather is held before the app's signal ran: the coordinator reads it at the load.
        f.weatherSettled = true
        f.loads.last?.loaded(Ad())
        #expect(f.presented.isEmpty && f.draws == 0)
    }

    @Test("AO-6a: weather held at the cold entry ends the cold opportunity") func ao6aAtEntry() {
        let f = Fixture()
        f.weatherSettled = true
        f.ready()
        f.enter(true)
        #expect(f.presented.isEmpty && f.draws == 0 && f.ads.hasFreshAd)
    }

    @Test("AO-6b: a failed first weather load (retry prompt) ends the cold opportunity and keeps the ad") func ao6b() {
        let f = Fixture()
        f.allow(true)
        f.enter(true)
        // The retry prompt shows: weatherSettledNow answers true.
        f.weatherSettled = true
        f.loads.last?.loaded(Ad())
        #expect(f.presented.isEmpty && f.ads.hasFreshAd)
    }

    @Test("AO-6c: an entry in a live process is evaluated as a return") func ao6c() {
        let f = Fixture().warm()
        f.allow(true)
        f.enter(true)
        f.loads.last?.loaded(Ad())
        #expect(f.presented.isEmpty, "no cold window: no present call at the load")
    }

    @Test("AO-7: a pending load is discarded when eligibility drops") func ao7() {
        let f = Fixture()
        f.allow(true)
        f.enter(true)
        let pending = f.loads.last
        f.allow(false)
        pending?.loaded(Ad())
        #expect(f.presented.isEmpty && !f.ads.hasFreshAd)
        f.allow(true)
        #expect(f.loads.count == 2)
        pending?.loaded(Ad())
        #expect(!f.ads.hasFreshAd, "the stale callback stays ignored after re-enabling")
    }

    @Test("AO-7, RC-8: a load answered after a gate closed without a refresh is dropped, and so is the reservation") func ao7NoRefresh() {
        let f = Fixture()
        f.allow(true)
        f.enter(true)
        f.allowed = false
        f.loads.last?.loaded(Ad())
        #expect(f.presented.isEmpty && !f.ads.hasFreshAd)
        let warm = Fixture().warm()
        warm.allow(true)
        warm.allowed = false
        warm.loads.last?.loaded(Ad())
        #expect(!warm.ads.hasFreshAd, "outside a cold window the answer is dropped too")
        warm.allowed = true
        warm.enter(true)
        #expect(warm.presented.isEmpty)
        let g = Fixture().warm()
        g.ready()
        g.allowed = false
        g.enter(true)
        #expect(g.presented.isEmpty && g.draws == 0 && g.disk == nil)
    }

    @Test("AO-8: one opportunity has at most one draw and one presentation") func ao8() {
        let f = Fixture().warm()
        f.ready()
        f.enter(true)
        f.enter(true)
        #expect(f.presented.count == 1 && f.draws == 1)
    }

    @Test("E-7: first-use setup still showing at the cold evaluation draws nothing") func e7() {
        let f = Fixture()
        f.setupDone = false
        f.allow(true)
        f.enter(true)
        f.loads.last?.loaded(Ad())
        #expect(f.presented.isEmpty && f.draws == 0)
    }

    @Test("Skipped entries draw nothing but preload") func skipped() {
        let f = Fixture()
        f.allow(true)
        f.loads.removeAll()
        f.ads.dropInventory()
        f.enter(false)
        #expect(f.draws == 0 && f.presented.isEmpty && f.loads.count == 1)
        f.loads.last?.loaded(Ad())
        #expect(f.presented.isEmpty, "a skipped cold entry opens no window")
    }

    @Test("No scene to present from means no draw") func noHost() {
        let f = Fixture().warm()
        f.ready()
        f.ads.attach(nil)
        f.enter(true)
        #expect(f.draws == 0 && f.disk == nil && !f.ads.hasHost)
    }

    @Test("The cold window ends when the user interacts") func coldWindowInteraction() {
        let f = Fixture()
        f.allow(true)
        f.enter(true)
        f.ads.endColdWindow()
        f.loads.last?.loaded(Ad())
        #expect(f.presented.isEmpty)
    }

    @Test("AL-1, AL-8: the charge is persisted before the present call") func al1() {
        let f = Fixture().warm()
        f.ready()
        f.enter(true)
        #expect(f.diskAtPresent == [AllowanceDay(date: a, count: 1)])
        #expect(f.listened == ["presenting"])
    }

    @Test("AL-8: a failed persist means no present call") func al8() {
        let f = Fixture().warm()
        f.ready()
        f.failWrites = true
        f.enter(true)
        #expect(f.diskAtPresent.isEmpty && f.presented.isEmpty && f.listened.isEmpty)
    }

    @Test("AL-2, AL-10: a charge survives a restart with cap 1") func al2() {
        let f = Fixture().warm()
        f.ready()
        f.enter(true)
        let restarted = Fixture(stored: f.disk).warm()
        restarted.ready()
        restarted.enter(true)
        #expect(restarted.presented.isEmpty && restarted.draws == 0)
    }

    @Test("AL-3, AL-10a: a later date starts at 0") func al3() {
        let f = Fixture(stored: AllowanceDay(date: a, count: 1)).warm()
        f.today = b
        f.ready()
        f.enter(true)
        #expect(f.presented.count == 1 && f.disk == AllowanceDay(date: b, count: 1))
    }

    @Test("AL-4a: an earlier date is skipped") func al4a() {
        let f = Fixture(stored: AllowanceDay(date: b, count: 1)).warm()
        f.ready()
        f.enter(true)
        #expect(f.presented.isEmpty && f.draws == 0)
        #expect(f.loads.isEmpty, "the allowance has no room: no request either")
    }

    @Test("AL-4d: the impression's date is charged") func al4d() {
        let f = Fixture().warm()
        f.ready()
        f.enter(true)
        f.today = b
        f.presented[0].events.showed()
        f.presented[0].events.impression()
        #expect(f.disk == AllowanceDay(date: b, count: 1))
        f.presented[0].events.dismissed()
        f.enter(true)
        #expect(f.presented.count == 1)
    }

    @Test("AL-5: cap 1→3 gives two more impressions today, then skips") func al5() {
        let f = Fixture().warm()
        f.ready()
        f.enter(true)
        f.presented[0].events.impression()
        f.presented[0].events.dismissed()
        f.enter(true)
        #expect(f.presented.count == 1)
        f.settings.dailyCap = 3
        f.ads.refresh()
        for i in 1...2 {
            f.loads.last?.loaded(Ad())
            f.enter(true)
            #expect(f.presented.count == 1 + i)
            f.presented.last?.events.impression()
            f.presented.last?.events.dismissed()
        }
        f.loads.last?.loaded(Ad())
        f.enter(true)
        #expect(f.presented.count == 3 && f.disk == AllowanceDay(date: a, count: 3))
    }

    @Test("AL-6, AL-6a: a lowered cap skips the next opportunity") func al6() {
        for count in [Int64(1), 3] {
            let f = Fixture(settings: AppOpenSettings(enabled: true, chance: 100, dailyCap: 3), stored: AllowanceDay(date: a, count: count)).warm()
            f.ready()
            f.settings.dailyCap = 1
            f.enter(true)
            #expect(f.presented.isEmpty && f.draws == 0, "count \(count)")
        }
    }

    @Test("AL-7: cap 0 never shows and leaves the count") func al7() {
        let f = Fixture(settings: AppOpenSettings(enabled: true, chance: 100, dailyCap: 0)).warm()
        f.allow(true)
        f.enter(true)
        #expect(f.loads.isEmpty && f.presented.isEmpty && f.disk == nil)
    }

    @Test("AL-8a: a second opportunity while presenting is ignored") func al8a() {
        let f = Fixture(settings: AppOpenSettings(enabled: true, chance: 100, dailyCap: 5)).warm()
        f.ready()
        f.enter(true)
        #expect(f.ads.presenting)
        f.ads.refresh()
        f.enter(true)
        #expect(f.presented.count == 1 && f.draws == 1)
        #expect(f.loads.count == 1, "no preload while presenting")
    }

    @Test("AL-9: a presentation error refunds and opens weather without a second draw") func al9() {
        let f = Fixture(stored: AllowanceDay(date: a, count: 0)).warm()
        f.ready()
        f.enter(true)
        f.presented[0].events.failedToShow()
        #expect(f.disk == AllowanceDay(date: a, count: 0))
        #expect(f.listened == ["presenting", "ended failed=true"])
        #expect(f.lifecycle.suffix(2) == ["show_failed", "request"], "the error is reported, then the next ad preloads")
        #expect(f.draws == 1 && !f.ads.presenting)
    }

    @Test("AL-9: a present call that throws is a presentation error") func al9Throws() {
        let f = Fixture().warm()
        f.ready()
        f.presentThrows = true
        f.enter(true)
        #expect(f.disk == AllowanceDay(date: a, count: 0) && !f.ads.presenting)
        #expect(f.listened == ["presenting", "ended failed=true"])
    }

    @Test("AL-11: two impression callbacks charge once") func al11() {
        let f = Fixture(settings: AppOpenSettings(enabled: true, chance: 100, dailyCap: 5)).warm()
        f.ready()
        f.enter(true)
        f.presented[0].events.impression()
        f.today = b
        f.presented[0].events.impression()
        #expect(f.disk == AllowanceDay(date: a, count: 1))
        #expect(f.lifecycle.filter { $0 == "impression" }.count == 1)
    }

    @Test("AL-12, PR-5: dismissal keeps the charge and preloads the next ad") func al12() {
        let f = Fixture(settings: AppOpenSettings(enabled: true, chance: 100, dailyCap: 2)).warm()
        f.ready()
        f.enter(true)
        let loads = f.loads.count
        f.presented[0].events.dismissed()
        #expect(f.disk == AllowanceDay(date: a, count: 1))
        #expect(f.loads.count == loads + 1, "the next ad preloads for a later opportunity")
        f.loads.last?.loaded(Ad())
        f.enter(true)
        #expect(f.presented.count == 2)
    }

    @Test("Events of a finished presentation change nothing") func staleEvents() {
        let f = Fixture(settings: AppOpenSettings(enabled: true, chance: 100, dailyCap: 5)).warm()
        f.ready()
        f.enter(true)
        let first = f.presented[0].events
        first.dismissed()
        first.failedToShow()
        first.impression()
        first.clicked()
        #expect(f.disk == AllowanceDay(date: a, count: 1))
        #expect(f.listened == ["presenting", "ended failed=false"])
    }

    @Test("E-10: a click-through is reported") func e10() {
        let f = Fixture().warm()
        f.ready()
        f.enter(true)
        f.presented[0].events.clicked()
        #expect(f.listened.last == "clicked")
    }

    @Test("Lifecycle events and load errors are tracked as app_open") func lifecycleEvents() {
        let f = Fixture().warm()
        f.allow(true)
        f.loads.last?.failed(3)
        f.clock += AppOpenAds.retryAfterFailureMs
        f.ads.refresh()
        f.loads.last?.loaded(Ad())
        f.enter(true)
        f.presented[0].events.showed()
        f.presented[0].events.impression()
        f.presented[0].events.dismissed()
        #expect(f.lifecycle == ["request", "failed", "request", "loaded", "show", "impression", "hide"])
        #expect(f.events.allSatisfy { $0.1["ad_format"] == .text("app_open") })
        #expect(f.events.contains { $0.0 == "ad_load_error" && $0.1["error_code"] == .number(3) })
        // Every event passes the schema.
        for (name, params) in f.events { #expect(AnalyticsSchema.validate(name, params) != nil, "\(name) \(params)") }
    }

    @Test("A failed load is retried at least a minute later") func retry() {
        let f = Fixture().warm()
        f.allow(true)
        f.loads.last?.failed(2)
        f.ads.refresh()
        f.enter(true)
        #expect(f.loads.count == 1)
        f.clock += AppOpenAds.retryAfterFailureMs - 1
        f.ads.refresh()
        #expect(f.loads.count == 1)
        f.clock += 1
        f.ads.refresh()
        #expect(f.loads.count == 2)
    }

    @Test("One load at a time") func oneLoad() {
        let f = Fixture().warm()
        f.allow(true)
        f.ads.refresh()
        f.enter(true)
        f.enter(false)
        #expect(f.loads.count == 1)
    }

    @Test("CODEX-3267-1, AO-7: the adapter starts no SDK request when a gate closed before its request runs")
    func stillWantedAtTheSdkCall() throws {
        let f = Fixture().warm()
        f.deferStart = true
        f.allow(true)
        let first = try #require(f.held.last)
        f.allowed = false
        #expect(!first.wanted(), "a gate closed without a refresh: not wanted")
        #expect(f.lifecycle.isEmpty, "no request is reported")
        f.allow(true)
        let second = try #require(f.held.last)
        #expect(f.held.count == 2, "the abandoned load did not block the next one")
        f.allow(false)
        #expect(!second.wanted(), "a refresh that closed the gate dropped the load")
        f.allow(true)
        #expect(try #require(f.held.last).wanted(), "the current load with open gates is wanted")
        #expect(!first.wanted() && !second.wanted(), "older loads stay unwanted")
        #expect(f.lifecycle == ["request"])
    }

    @Test("CODEX-3267-17: a cap lowered to 0, or a spent day, starts no SDK request and reports none")
    func stillWantedReadsTheAllowance() throws {
        let f = Fixture(settings: AppOpenSettings(enabled: true, chance: 100, dailyCap: 3)).warm()
        f.deferStart = true
        f.allow(true)
        let held = try #require(f.held.last)
        f.settings.dailyCap = 0
        #expect(!held.wanted(), "cap 0 at the SDK call")
        #expect(f.lifecycle.isEmpty)
        f.settings.dailyCap = 3
        f.disk = AllowanceDay(date: a, count: 3)
        f.ads.refresh()
        #expect(f.held.count == 1, "a spent day starts no load")
        f.disk = AllowanceDay(date: a, count: 2)
        f.ads.refresh()
        let next = try #require(f.held.last)
        f.disk = AllowanceDay(date: a, count: 3)
        #expect(!next.wanted(), "spent between the load and the SDK call")
        #expect(f.lifecycle.isEmpty)
    }

    @Test("A changed request rule replaces the loaded ad") func requestRule() {
        let f = Fixture().warm()
        let old = f.ready()
        f.ads.dropInventory()
        #expect(f.loads.count == 2 && !f.ads.hasFreshAd)
        f.loads.last?.loaded(Ad())
        f.enter(true)
        #expect(f.presented.count == 1 && f.presented[0].ad !== old)
    }

    // MARK: #3349 (no request and no loaded ad while the chance is 0)

    @Test("#3349: chance 0 with allowance left makes no request, at any entry") func noRequestAtChance0() {
        let f = Fixture(settings: AppOpenSettings(enabled: true, chance: 0, dailyCap: 1))
        f.allow(true)
        f.warm().enter(true)
        f.enter(false)
        f.clock += AppOpenPolicy.maxAgeMs
        f.enter(true)
        #expect(f.allowance.permits(a, cap: 1), "the allowance has room")
        #expect(f.loads.isEmpty && f.events.isEmpty, "no request, and none reported")
        #expect(f.presented.isEmpty && f.draws == 0 && f.disk == nil)
    }

    @Test("#3349: a loaded ad is discarded when the chance changes to 0, and never shown later") func discardedAtChance0() {
        let f = Fixture(settings: AppOpenSettings(enabled: true, chance: 100, dailyCap: 5)).warm()
        let discarded = f.ready()
        f.settings.chance = 0
        f.ads.refresh()
        #expect(!f.ads.hasFreshAd, "discarded, like RC-15")
        f.enter(true)
        #expect(f.presented.isEmpty && f.draws == 0 && f.disk == nil, "nothing shows at the next opportunity")
        #expect(f.loads.count == 1, "no new request while the chance is 0")
        f.settings.chance = 100
        f.ads.refresh()
        #expect(f.loads.count == 2, "a positive chance starts a new load")
        f.enter(true)
        #expect(f.presented.isEmpty, "no ad held: the discarded one is never shown")
        let fresh = Ad()
        f.loads.last?.loaded(fresh)
        f.enter(true)
        #expect(f.presented.count == 1 && f.presented[0].ad === fresh && f.presented[0].ad !== discarded)
    }

    @Test("#3349: a load in flight when the chance changes to 0 is discarded when it completes") func inFlightAtChance0() throws {
        let f = Fixture().warm()
        f.allow(true)
        let pending = try #require(f.loads.last)
        f.settings.chance = 0
        f.ads.refresh()
        #expect(!f.ads.loading, "the pending load is dropped")
        pending.loaded(Ad())
        #expect(!f.ads.hasFreshAd && f.lifecycle == ["request"], "its answer is discarded and not reported as loaded")
        f.settings.chance = 100
        f.ads.refresh()
        #expect(f.loads.count == 2)
        pending.loaded(Ad())
        #expect(!f.ads.hasFreshAd, "the stale callback stays ignored after the chance returns")
        // The chance is read at the answer: dropped without a refresh too.
        let g = Fixture().warm()
        g.allow(true)
        g.settings.chance = 0
        g.loads.last?.loaded(Ad())
        #expect(!g.ads.hasFreshAd)
        g.enter(true)
        #expect(g.presented.isEmpty && g.draws == 0)
        // A cold launch's window: the answer shows nothing.
        let cold = Fixture()
        cold.allow(true)
        cold.enter(true)
        cold.settings.chance = 0
        cold.ads.refresh()
        cold.loads.last?.loaded(Ad())
        #expect(cold.presented.isEmpty && cold.draws == 0 && !cold.ads.hasFreshAd)
    }

    @Test("#3349: the chance changing from 0 to 100 starts a load, and the next opportunity shows") func chanceReturns() {
        let f = Fixture(settings: AppOpenSettings(enabled: true, chance: 0, dailyCap: 1)).warm()
        f.allow(true)
        #expect(f.loads.isEmpty)
        f.settings.chance = 100
        f.ads.refresh()
        #expect(f.loads.count == 1 && f.lifecycle == ["request"])
        let ad = Ad()
        f.loads.last?.loaded(ad)
        f.enter(true)
        #expect(f.presented.count == 1 && f.presented[0].ad === ad && f.draws == 1)
        #expect(f.disk == AllowanceDay(date: a, count: 1))
    }

    @Test("#3349: the adapter starts no SDK request when the chance became 0 before its request runs")
    func stillWantedReadsTheChance() throws {
        let f = Fixture().warm()
        f.deferStart = true
        f.allow(true)
        let held = try #require(f.held.last)
        f.settings.chance = 0
        #expect(!held.wanted(), "chance 0 at the SDK call")
        #expect(f.lifecycle.isEmpty, "no request is reported")
        f.settings.chance = 100
        f.ads.refresh()
        #expect(f.held.count == 2, "the abandoned load did not block the next one")
        #expect(try #require(f.held.last).wanted())
        #expect(!held.wanted() && f.lifecycle == ["request"])
    }

    @Test("#3349, PR-5: a chance of 0 activated during a presentation preloads nothing after the dismissal")
    func noPreloadAfterDismissalAtChance0() {
        let f = Fixture(settings: AppOpenSettings(enabled: true, chance: 100, dailyCap: 5)).warm()
        f.ready()
        f.enter(true)
        #expect(f.presented.count == 1)
        f.settings.chance = 0
        f.ads.refresh()
        f.presented[0].events.impression()
        f.presented[0].events.dismissed()
        #expect(f.loads.count == 1 && f.listened == ["presenting", "ended failed=false"])
        #expect(f.disk == AllowanceDay(date: a, count: 1), "the shown ad keeps its charge")
    }

    @Test("#3349: the failure of a load dropped at chance 0 sets no retry wait; a positive chance loads at once")
    func failureOfADroppedLoad() throws {
        let f = Fixture().warm()
        f.allow(true)
        let pending = try #require(f.loads.last)
        f.settings.chance = 0
        f.ads.refresh()
        pending.failed(3)
        #expect(f.lifecycle == ["request"] && !f.events.contains { $0.0 == "ad_load_error" }, "the dropped load's failure is not reported")
        f.settings.chance = 100
        f.ads.refresh()
        #expect(f.loads.count == 2, "no 60 s wait after a failure that was not this coordinator's load any more")
    }

    // MARK: #3376 (scene disconnect without SDK dismissal callback)

    @Test("#3376, AL-10, AL-12: ending a presentation on scene disconnect before impression keeps the charge, clears presenting, preloads, and ignores late callbacks")
    func endPresentationBeforeImpression() {
        let f = Fixture(settings: AppOpenSettings(enabled: true, chance: 100, dailyCap: 2)).warm()
        f.ready()
        f.enter(true)
        #expect(f.ads.presenting && f.disk == AllowanceDay(date: a, count: 1))
        let events = f.presented[0].events
        let loadsBefore = f.loads.count
        let lifecycleBefore = f.lifecycle

        f.ads.endPresentation()
        #expect(!f.ads.presenting)
        #expect(f.disk == AllowanceDay(date: a, count: 1), "not a presentation error (AL-9): charge stays (AL-10, AL-12)")
        #expect(f.listened == ["presenting", "ended failed=false"])
        #expect(f.loads.count == loadsBefore + 1, "next ad preloads once presentation ends")
        #expect(f.lifecycle == lifecycleBefore + ["request"], "no synthetic hide or show_failed emitted")

        // Late SDK callbacks after disconnect must all be ignored (no refund, no midnight move, no duplicate end, no click).
        f.today = b
        events.showed()
        events.impression()
        events.clicked()
        events.failedToShow()
        events.dismissed()
        #expect(f.disk == AllowanceDay(date: a, count: 1))
        #expect(f.listened == ["presenting", "ended failed=false"])
        #expect(f.lifecycle == lifecycleBefore + ["request"])

        // A later eligible entry shows the newly preloaded ad.
        f.today = a
        f.loads.last?.loaded(Ad())
        f.enter(true)
        #expect(f.presented.count == 2 && f.ads.presenting && f.disk == AllowanceDay(date: a, count: 2))
    }

    @Test("#3376, AL-10, AL-12: ending a presentation on scene disconnect after impression (including across midnight) keeps the impression-date charge and respects cap")
    func endPresentationAfterImpression() {
        // Cap 1, impression crosses midnight from day A to day B: charge stays (B, 1), blocking another show on day B.
        let f = Fixture(settings: AppOpenSettings(enabled: true, chance: 100, dailyCap: 1)).warm()
        f.ready()
        f.enter(true)
        f.today = b
        f.presented[0].events.showed()
        f.presented[0].events.impression()
        #expect(f.disk == AllowanceDay(date: b, count: 1))
        let loadsBefore = f.loads.count

        f.ads.endPresentation()
        #expect(!f.ads.presenting)
        #expect(f.disk == AllowanceDay(date: b, count: 1), "impression date charge stays")
        #expect(f.listened == ["presenting", "ended failed=false"])
        #expect(f.loads.count == loadsBefore, "cap 1 spent on day B: no preload")

        // Late callbacks after disconnect change nothing.
        f.presented[0].events.failedToShow()
        f.presented[0].events.dismissed()
        #expect(f.disk == AllowanceDay(date: b, count: 1))
        #expect(f.listened == ["presenting", "ended failed=false"])

        // Same day B: still capped; next day: preloads and shows.
        f.enter(true)
        #expect(f.presented.count == 1)
        f.today = b + 1
        f.ads.refresh()
        #expect(f.loads.count == loadsBefore + 1)
        f.loads.last?.loaded(Ad())
        f.enter(true)
        #expect(f.presented.count == 2 && f.disk == AllowanceDay(date: b + 1, count: 1))
    }

    @Test("#3376: ending a presentation releases the presented creative and is a no-op when not presenting")
    func endPresentationReleasesCreativeAndIsIdempotent() {
        let f = Fixture(settings: AppOpenSettings(enabled: true, chance: 100, dailyCap: 2)).warm()
        f.ads.endPresentation()
        #expect(!f.ads.presenting && f.listened.isEmpty)

        weak var weakAd: Ad?
        do {
            let ad = f.ready()
            weakAd = ad
            f.enter(true)
            f.presented.removeAll()
        }
        #expect(weakAd != nil, "Presentation retains the creative while active")
        f.ads.endPresentation()
        #expect(weakAd == nil, "creative is released when the presentation ends on disconnect")
        f.ads.endPresentation()
        #expect(f.listened == ["presenting", "ended failed=false"], "second call is a no-op")
    }
}
