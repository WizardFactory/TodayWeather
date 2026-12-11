import Foundation
import Testing
import TWDomain
@testable import TodayWeather

/// `StripReservation` alone with a full-screen ad's presentation delivered synchronously (#3389, port of Android
/// `StripReservationTest`, CODEX-3348-4, -14, -17, -18, -19, -20, -21): while the ad covers the window of the last
/// plan nothing is reserved or released; its end starts a fresh quiet period, so a pending plan applies `quietMs` after
/// it, never sooner. Every order of presentation events against the quiet timer, plus two scenes on one `AppOpenService`.
@MainActor
struct StripReservationTests {
    typealias Clock = HostedShellTests.PageOverTabsWindowTests.Clock

    private let strip = Strip(width: 361, height: 56)
    private let wide = Strip(width: 600, height: 90)
    private let quiet = Int64(StripReservation.quietMs)

    /// `strip` reserved in window `"w1"`, then a release under a finger and the lift: queued for `quiet` ms.
    private func queuedRelease(_ clock: Clock) -> StripReservation {
        let reservation = StripReservation(initial: strip, clock: clock)
        reservation.target(strip, window: "w1")
        reservation.touchDown()
        reservation.target(nil, window: "w1")
        reservation.touchUp()
        return reservation
    }

    @Test func withoutAnAdTheReleaseRunsAtTheQuietMoment() {
        let clock = Clock()
        let reservation = queuedRelease(clock)
        clock.advance(quiet - 1)
        #expect(reservation.reserved == strip)
        clock.advance(2)
        #expect(reservation.reserved == nil)
    }

    /// CODEX-3348-17: shown 50 ms after the lift, closed at 298 ms: the release waits 300 ms after the close.
    @Test func anAdBeforeTheTimerHoldsItAndItsEndStartsAFreshQuietPeriod() {
        let clock = Clock()
        let reservation = queuedRelease(clock)
        clock.advance(50)
        reservation.presentationStarted()
        clock.advance(248)
        reservation.presentationEnded()
        clock.advance(quiet - 1)
        #expect(reservation.reserved == strip, "less than 300 ms after the close")
        clock.advance(2)
        #expect(reservation.reserved == nil)
    }

    /// CODEX-3348-4: shown right before the timer fires: the timer does not release while presented.
    @Test func anAdAtTheTimersMomentHoldsIt() {
        let clock = Clock()
        let reservation = queuedRelease(clock)
        clock.advance(quiet - 1)
        reservation.presentationStarted()
        clock.advance(10_000)
        #expect(reservation.reserved == strip)
        reservation.presentationEnded()
        clock.advance(quiet - 1)
        #expect(reservation.reserved == strip)
        clock.advance(2)
        #expect(reservation.reserved == nil)
    }

    /// After the timer the release has applied; a strip planned during the ad waits for its end and a quiet period.
    @Test func anAdAfterTheTimerHoldsLaterPlans() {
        let clock = Clock()
        let reservation = queuedRelease(clock)
        clock.advance(quiet + 1)
        #expect(reservation.reserved == nil)
        reservation.presentationStarted()
        reservation.target(strip, window: "w1")
        clock.advance(10_000)
        #expect(reservation.reserved == nil, "nothing is reserved while the ad covers the window")
        reservation.presentationEnded()
        clock.advance(quiet - 1)
        #expect(reservation.reserved == nil)
        clock.advance(2)
        #expect(reservation.reserved == strip)
    }

    /// CODEX-3348-18: shown at 298 ms and failed at 302 ms, with no plan between; later the window changes and a second
    /// ad is shown over it, then the banner gets no fill there: the strip stays while the second ad is presented.
    @Test func aPresentationThatFailsInOneFrameLeavesNothingBehind() {
        let clock = Clock()
        let reservation = queuedRelease(clock)
        clock.advance(298)
        reservation.presentationStarted()
        clock.advance(4)
        reservation.presentationEnded()
        clock.advance(quiet - 1)
        #expect(reservation.reserved == strip)
        clock.advance(2)
        #expect(reservation.reserved == nil)
        reservation.target(wide, window: "w2")
        #expect(reservation.reserved == wide, "the new window's strip, at once")
        reservation.presentationStarted()
        reservation.target(nil, window: "w2")
        clock.advance(10_000)
        #expect(reservation.reserved == wide, "the second ad covers the window: no release")
        reservation.presentationEnded()
        clock.advance(quiet + 1)
        #expect(reservation.reserved == nil)
    }

    @Test func twoPresentationsInARow() {
        let clock = Clock()
        let reservation = queuedRelease(clock)
        clock.advance(50)
        reservation.presentationStarted()
        clock.advance(50)
        reservation.presentationEnded()
        clock.advance(50)
        reservation.presentationStarted()
        clock.advance(250)
        reservation.presentationEnded()
        clock.advance(quiet - 1)
        #expect(reservation.reserved == strip)
        clock.advance(2)
        #expect(reservation.reserved == nil)
    }

    /// CODEX-3348-14: a plan for another window during the ad follows the normal rules, and so do later ones.
    @Test func aPlanForAnotherWindowFollowsTheNormalRules() {
        let clock = Clock()
        let reservation = StripReservation(initial: strip, clock: clock)
        reservation.target(strip, window: "w1")
        reservation.presentationStarted()
        reservation.target(nil, window: "w2")
        #expect(reservation.reserved == nil, "another window: at once")
        reservation.target(strip, window: "w1")
        #expect(reservation.reserved == strip, "and back: the viewport has changed anyway")
    }

    /// CODEX-3348-19: a release planned while the ad covers the window applies `quietMs` after the end.
    @Test func aNoFillDuringTheAdIsReleasedAQuietPeriodAfterTheEnd() {
        let clock = Clock()
        let reservation = StripReservation(initial: strip, clock: clock)
        reservation.target(strip, window: "w1")
        reservation.presentationStarted()
        clock.advance(1_000)
        reservation.target(nil, window: "w1")
        clock.advance(10_000)
        #expect(reservation.reserved == strip, "the ad covers the window")
        reservation.presentationEnded()
        clock.advance(quiet - 1)
        #expect(reservation.reserved == strip)
        clock.advance(2)
        #expect(reservation.reserved == nil)
    }

    /// CODEX-3348-20: a lift's quiet period keeps its original deadline when the window changes during the ad.
    @Test func aPlanForAnotherWindowDuringTheAdKeepsTheLiftsQuietPeriod() {
        func run(withAd: Bool) -> [Strip?] {
            let clock = Clock()
            let reservation = queuedRelease(clock)
            if withAd {
                clock.advance(50)
                reservation.presentationStarted()
                clock.advance(20)
            } else {
                clock.advance(70)
            }
            reservation.target(strip, window: "w2")
            reservation.target(nil, window: "w2")
            clock.advance(1)
            var seen = [reservation.reserved]
            clock.advance(quiet - 72)
            seen.append(reservation.reserved)
            clock.advance(2)
            seen.append(reservation.reserved)
            return seen
        }
        #expect(run(withAd: true) == [strip, strip, nil])
        #expect(run(withAd: true) == run(withAd: false))
    }

    /// A reservation that attaches while an ad is already presented follows the normal rules.
    @Test func aReservationCreatedUnderTheAdFollowsTheNormalRules() {
        let clock = Clock()
        let reservation = StripReservation(initial: strip, clock: clock)
        reservation.presentationOngoing()
        reservation.target(nil, window: "w1")
        #expect(reservation.reserved == nil)
        reservation.presentationEnded()
        reservation.target(strip, window: "w1")
        clock.advance(quiet - 1)
        #expect(reservation.reserved == nil)
        clock.advance(2)
        #expect(reservation.reserved == strip)
    }

    /// #3389: two scenes sharing one `AppOpenService`: presenting over scene A holds only scene A's reservation;
    /// scene B's reservation releases immediately when its target turns off.
    @Test func twoScenesOnlyTheCoveredSceneHoldsItsStrip() {
        @MainActor final class Ad: AppOpenCreative {}
        @MainActor final class Scene: AppOpenPresenter {
            let token: String
            var events: (any AppOpenEvents)?
            init(_ token: String) { self.token = token }
            func present(_ ad: any AppOpenCreative, events: any AppOpenEvents) throws { self.events = events }
            func presenting() {}
            func ended(failed: Bool) {}
        }

        let clock = Clock()
        let reader = AppOpenRemoteConfig()
        var disk: AllowanceDay?
        var loadAd: (@MainActor (any AppOpenCreative) -> Void)?
        let service = AppOpenService(
            request: { wanted, loaded, _ in if wanted() { loadAd = loaded } },
            allowance: DailyAllowance(load: { disk }, save: { disk = $0; return true }),
            entries: AppOpenEntries(), config: reader, canRequestAds: { true }, unitUsable: true,
            today: { 20_261_212 }, clock: { clock.nowMs }, draw: { 0 }, track: { _, _ in },
            setupDone: { true }, weatherSettledNow: { true }, scheduler: clock)
        reader.activated(["tw_app_open_enabled": "true", "tw_app_open_chance": "100", "tw_app_open_daily_cap": "5"])
        service.sdkReady()

        let sceneA = Scene("scene-a"), sceneB = Scene("scene-b")
        service.activated(sceneA)
        clock.advance(AppOpenService.routeSettleMs)
        loadAd?(Ad())

        let resA = StripReservation(initial: strip, clock: clock)
        let resB = StripReservation(initial: strip, clock: clock)
        resA.follow(service.presentation(for: "scene-a"))
        resB.follow(service.presentation(for: "scene-b"))
        resA.target(strip, window: "wA")
        resB.target(strip, window: "wB")

        // App Open presents over scene A: scene A keeps its strip, scene B releases immediately.
        service.detach(sceneA)
        service.appEnteredBackground()
        service.activated(sceneA)
        clock.advance(AppOpenService.routeSettleMs)
        #expect(service.presentedToken == "scene-a")
        resA.target(nil, window: "wA")
        resB.target(nil, window: "wB")
        #expect(resA.reserved == strip, "scene A is covered by App Open: strip held")
        #expect(resB.reserved == nil, "scene B is not covered: strip released immediately")

        // Close on scene A: target restored before quiet period ends -> scene A keeps its strip unchanged.
        sceneA.events?.dismissed()
        resA.target(strip, window: "wA")
        clock.advance(quiet + 1)
        #expect(resA.reserved == strip)

        // Now scene B presents: scene B holds its strip, scene A releases immediately.
        resB.target(strip, window: "wB")
        #expect(resB.reserved == strip)
        loadAd?(Ad())
        service.detach(sceneA)
        service.appEnteredBackground()
        service.activated(sceneB)
        clock.advance(AppOpenService.routeSettleMs)
        #expect(service.presentedToken == "scene-b")
        resA.target(nil, window: "wA")
        resB.target(nil, window: "wB")
        #expect(resB.reserved == strip, "scene B is covered: strip held")
        #expect(resA.reserved == nil, "scene A is not covered: strip released immediately")

        sceneB.events?.dismissed()
        resA.follow(nil)
        resB.follow(nil)
        #expect(service.listenedTokens == 0)
    }
}
