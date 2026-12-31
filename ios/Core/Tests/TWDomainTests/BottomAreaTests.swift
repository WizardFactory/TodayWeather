import Foundation
import Testing
import TWDomain

/// The bottom area's height model (specs/issue-3246.md, Bottom area; #3261, ported from the Android `BottomAreaTest` of
/// #3259): the strip's inner width, the page viewport left above the menu, the gap, the banner strip and the home
/// indicator's inset, the 360 pt omission rule and the keyboard.
struct BottomAreaTests {
    /// An iPhone 16 in portrait: a 59 pt top safe area (status bar and Dynamic Island) and the 34 pt home indicator.
    static let phone = WindowSize(width: 393, height: 852, topInset: 59, bottomInset: 34, sideInsets: 0)
    /// An iPhone SE (3rd generation): a 20 pt status bar and no home indicator.
    static let small = WindowSize(width: 375, height: 667, topInset: 20, bottomInset: 0, sideInsets: 0)
    /// An iPhone 16 in landscape: no status bar, the side insets of the Dynamic Island and the home indicator's 21 pt.
    static let landscape = WindowSize(width: 852, height: 393, topInset: 0, bottomInset: 21, sideInsets: 118)

    /// The anchored adaptive banner's height for a width, close to what the Ads SDK computes for a portrait phone.
    static let adaptive: @Sendable (Int) -> Int = { width in min(90, max(50, width * 50 / 320)) }

    /// The menu block at the default text size (one label line: 56 pt surface + 4 pt top gap) and at the largest accessibility size.
    static let menuDefault: Double = 60
    static let menuLargest: Double = 240

    @Test func BA_1_theViewportEndsAtTheBottomAreaAndTheInsetCountsOnce() {
        let banner = 56
        let area = BottomArea.height(menuBlock: Self.menuDefault, banner: banner, bottomInset: Self.phone.bottomInset)
        #expect(area == Self.menuDefault + BottomArea.gap - BottomArea.menuTopPadding + Double(banner) + BottomArea.stripBottom + BottomArea.menuBottomOffset(bottomInset: 34))
        #expect(BottomArea.menuBottomOffset(bottomInset: 34) == 21)
        #expect(BottomArea.viewport(Self.phone, menuBlock: Self.menuDefault, banner: banner) == 852 - 59 - area)
    }

    @Test func BA_2_theStripIsTheWindowWithoutTheSideInsetsAndBothMargins() {
        #expect(BottomArea.stripWidth(Self.phone) == 393 - 2 * 16)
        var narrowLandscape = Self.landscape
        narrowLandscape.width = 700
        #expect(BottomArea.stripWidth(narrowLandscape) == 700 - 118 - 32, "the side insets are not the strip's")
        var odd = Self.phone
        odd.width = 393.9
        #expect(BottomArea.stripWidth(odd) == 361, "whole points, rounded down: the banner never overflows the strip")
        #expect(BottomArea.menuTopPadding + (BottomArea.stripHeight(banner: 0) - BottomArea.stripBottom) == BottomArea.gap,
                "between the menu surface and the banner lies the 4 pt gap")
    }

    /// CODEX-3269-16: the banner is requested at the menu's own width, the window's inner width capped at the menu's
    /// 600 pt, so on a wide window (an iPad, a phone in landscape) its edges stay the menu's (BA-2); the adaptive height
    /// and BA-7 then use that width.
    @Test func BA_2_theStripIsTheMenusWidthUpToItsCap() {
        #expect(BottomArea.menuMaxWidth == 600)
        func window(_ width: Double, sides: Double = 0) -> WindowSize {
            WindowSize(width: width, height: 1000, topInset: 24, bottomInset: 20, sideInsets: sides)
        }
        #expect(BottomArea.stripWidth(window(500)) == 468, "under the cap: the window without both margins")
        #expect(BottomArea.stripWidth(window(632)) == 600, "exactly the cap")
        #expect(BottomArea.stripWidth(window(631.5)) == 599)
        #expect(BottomArea.stripWidth(window(1024)) == 600, "an iPad window: the menu's 600 pt, not 992")
        #expect(BottomArea.stripWidth(Self.landscape) == 600, "a phone in landscape: 702 pt inside, the menu is 600")
        #expect(BottomArea.stripWidth(window(1366, sides: 40)) == 600)
        var asked: [Int] = []
        let plan = BottomArea.plan(window(1024), menuBlock: Self.menuDefault,
                                   bannerHeight: { asked.append($0); return Self.adaptive($0) }, wanted: true, hidden: false)
        #expect(asked == [600] && plan.slot == Strip(width: 600, height: 90), "the adaptive height for 600 pt: \(asked)")
    }

    @Test func BA_3_anEligibleBannerTargetsAStripAtTheAdaptiveHeightForItsWidth() {
        let plan = BottomArea.plan(Self.phone, menuBlock: Self.menuDefault, bannerHeight: Self.adaptive, wanted: true, hidden: false)
        #expect(plan.target == Strip(width: 361, height: 56))
        #expect(plan.slot == plan.target)
        #expect(BottomArea.plan(Self.phone, menuBlock: Self.menuDefault, bannerHeight: Self.adaptive, wanted: false, hidden: false)
                == StripPlan(slot: Strip(width: 361, height: 56), target: nil),
                "the slot is known before the banner is wanted, so a request has its width")
    }

    @Test func BA_6_aHiddenBannerTargetsNoStripButKeepsItsSlot() {
        #expect(BottomArea.plan(Self.phone, menuBlock: Self.menuDefault, bannerHeight: Self.adaptive, wanted: true, hidden: true)
                == StripPlan(slot: Strip(width: 361, height: 56), target: nil))
    }

    @Test func BA_7_theSmallIPhoneKeepsTheBannerAtTheDefaultSize() {
        let plan = BottomArea.plan(Self.small, menuBlock: Self.menuDefault, bannerHeight: Self.adaptive, wanted: true, hidden: false)
        #expect(plan.target == Strip(width: 343, height: 53))
    }

    @Test func BA_7_theLargestTextOmitsTheBanner() {
        // The same window keeps the banner at the default text size and omits it at the largest.
        #expect(BottomArea.fits(Self.small, menuBlock: Self.menuDefault, banner: 53))
        #expect(!BottomArea.fits(Self.small, menuBlock: Self.menuLargest, banner: 53))
        #expect(BottomArea.plan(Self.small, menuBlock: Self.menuLargest, bannerHeight: Self.adaptive, wanted: true, hidden: false)
                == StripPlan(slot: nil, target: nil))
    }

    @Test func BA_7_landscapeOmitsTheBanner() {
        #expect(BottomArea.plan(Self.landscape, menuBlock: Self.menuDefault, bannerHeight: Self.adaptive, wanted: true, hidden: false)
                == StripPlan(slot: nil, target: nil))
    }

    @Test func BA_7_theInsetAndTheBannerHeightForTheWidthDecide() {
        let banner = 56
        let exact = BottomArea.height(menuBlock: Self.menuDefault, banner: banner, bottomInset: 0) + 360
        #expect(BottomArea.fits(WindowSize(width: 393, height: exact, topInset: 0, bottomInset: 0, sideInsets: 0),
                                menuBlock: Self.menuDefault, banner: banner), "360 pt exactly is enough")
        #expect(!BottomArea.fits(WindowSize(width: 393, height: exact - 0.5, topInset: 0, bottomInset: 0, sideInsets: 0),
                                 menuBlock: Self.menuDefault, banner: banner))
        // The home indicator's inset counts: the same height fits without it and not with it.
        #expect(!BottomArea.fits(WindowSize(width: 393, height: exact, topInset: 0, bottomInset: 34, sideInsets: 0),
                                 menuBlock: Self.menuDefault, banner: banner))
        // A wider window gets a taller banner, which a short window cannot fit.
        let pad = WindowSize(width: 1024, height: 550, topInset: 24, bottomInset: 20, sideInsets: 0)
        #expect(Self.adaptive(BottomArea.stripWidth(pad)) == 90)
        #expect(!BottomArea.fits(pad, menuBlock: Self.menuDefault, banner: 90))
        #expect(BottomArea.fits(pad, menuBlock: Self.menuDefault, banner: 50))
    }

    @Test func BA_7_noMeasuredMenuOrNoWidthMeansNoStrip() {
        #expect(BottomArea.plan(Self.phone, menuBlock: 0, bannerHeight: Self.adaptive, wanted: true, hidden: false)
                == StripPlan(slot: nil, target: nil))
        var narrow = Self.phone
        narrow.width = 32
        #expect(BottomArea.plan(narrow, menuBlock: Self.menuDefault, bannerHeight: Self.adaptive, wanted: true, hidden: false)
                == StripPlan(slot: nil, target: nil))
        #expect(BottomArea.plan(Self.phone, menuBlock: Self.menuDefault, bannerHeight: { _ in 0 }, wanted: true, hidden: false).target
                == nil, "a banner without height has no strip")
    }

    @Test func BA_10_withoutABannerTheViewportExtendsToTheMenu() {
        #expect(BottomArea.height(menuBlock: Self.menuDefault, banner: nil, bottomInset: 34) == Self.menuDefault + 21)
        #expect(BottomArea.height(menuBlock: Self.menuDefault, banner: nil, bottomInset: 0) == Self.menuDefault + 8)
        #expect(BottomArea.viewport(Self.phone, menuBlock: Self.menuDefault, banner: nil) == 852 - 59 - Self.menuDefault - 21)
    }

    @Test func BA_11_theKeyboardEndsTheViewportAtItsTop() {
        let below = BottomArea.height(menuBlock: Self.menuDefault, banner: nil, bottomInset: 34)
        #expect(BottomArea.keyboardPadding(keyboard: 336, belowPage: below) == 336 - below)
        #expect(BottomArea.keyboardPadding(keyboard: 0, belowPage: below) == 0, "a closed keyboard")
        #expect(BottomArea.keyboardPadding(keyboard: below - 1, belowPage: below) == 0, "one lower than the bottom area")
    }

    @Test func theConstantsAreTheSpecsStartingValues() {
        #expect(BottomArea.minViewport == 360)
        #expect(BottomArea.margin == 16)
        #expect(BottomArea.gap == 4 && BottomArea.menuTopPadding == 4 && BottomArea.stripBottom == 0,
                "iOS: the banner 4 pt above the menu (AK, 2026-12-10)")
        #expect(BottomArea.menuBottomOffset(bottomInset: -1) == 8, "negative inset clamps to 8 pt fallback")
        #expect(BottomArea.menuBottomOffset(bottomInset: 0) == 8, "home-button iPhone SE keeps 8 pt clearance")
        #expect(BottomArea.menuBottomOffset(bottomInset: 0.5) == 8, "sub-8 pt inset clamps to 8 pt fallback")
        #expect(BottomArea.menuBottomOffset(bottomInset: 20) == 20, "iPad keeps its 20 pt inset")
        #expect(BottomArea.menuBottomOffset(bottomInset: 21) == 21, "Face ID landscape keeps its 21 pt inset")
        #expect(BottomArea.menuBottomOffset(bottomInset: 21.5) == 21, "fractional Face ID inset above 21 pt compresses to 21 pt")
        #expect(BottomArea.menuBottomOffset(bottomInset: 34) == 21, "Face ID portrait lowers to 21 pt (AK, 2026-12-10)")
        #expect(BottomArea.menuBottomOffset(bottomInset: 34.5) == 34.5, "inset above 34 pt stays untouched")
        #expect(BottomArea.menuBottomOffset(bottomInset: 56) == 56, "larger system exclusions stay untouched")
    }
}

/// The banner strip's reservation (specs/issue-3246.md BA-3 to BA-6, BA-9, BA-10; ported from the Android
/// `BannerStripTest`): the layout reserves or releases the strip only at a stable transition, with no touch and no
/// scroll in progress, so a fill, a failure or a hide never moves the menu under a finger.
struct BannerStripTests {
    let strip = Strip(width: 361, height: 56)

    @Test func BA_3_anEligibleBannerReservesItsStripAtOnceWhenNothingMoves() {
        let machine = BannerStrip()
        #expect(machine.reserved == nil)
        #expect(machine.target(strip) == strip)
        #expect(machine.stable)
    }

    @Test func BA_5_noTransitionWhileATouchIsDown() {
        let machine = BannerStrip()
        machine.touchDown()
        #expect(machine.target(strip) == nil, "a touch is in progress")
        #expect(!machine.stable)
        machine.touchUp()
        #expect(machine.reserved == nil, "a fling may follow the lift: wait for the quiet period")
        #expect(machine.quiet() == strip)
    }

    @Test func BA_5_noTransitionWhileAScrollGoesOn() {
        let machine = BannerStrip()
        machine.target(strip)
        machine.scrolled()
        #expect(machine.target(nil) == strip, "the release waits for the scroll to end")
        machine.scrolled()
        #expect(machine.reserved == strip)
        #expect(machine.quiet() == nil)
    }

    @Test func BA_5_aQuietPeriodDuringATouchDoesNotCount() {
        let machine = BannerStrip()
        machine.scrolled()
        machine.touchDown()
        machine.target(strip)
        #expect(machine.quiet() == nil, "the finger is still down")
        machine.touchUp()
        #expect(machine.quiet() == strip)
    }

    @Test func BA_4_aNoFillReleasesTheStripAtTheNextStableTransition() {
        let machine = BannerStrip()
        machine.target(strip)
        machine.touchDown()
        #expect(machine.target(nil) == strip, "kept while the touch goes on")
        machine.touchUp()
        #expect(machine.reserved == strip)
        #expect(machine.quiet() == nil)
    }

    @Test func BA_5_aTargetThatReturnsBeforeTheTransitionChangesNothing() {
        let machine = BannerStrip()
        machine.target(strip)
        machine.touchDown()
        machine.target(nil)
        machine.target(strip)
        machine.touchUp()
        #expect(machine.quiet() == strip)
    }

    @Test func BA_6_aHideIsAppliedAtTheStableMomentAfterTheUserActionThatCausedIt() {
        let machine = BannerStrip()
        machine.target(strip)
        machine.touchDown()
        machine.touchUp()
        #expect(machine.target(nil) == strip)
        #expect(machine.quiet() == nil)
        #expect(machine.target(strip) == strip, "the sheet closes: the strip returns at the next stable moment")
    }

    @Test func BA_9_aNewWidthIsATransitionToo() {
        let machine = BannerStrip()
        machine.target(strip)
        let wider = Strip(width: 600, height: 90)
        machine.scrolled()
        #expect(machine.target(wider) == strip)
        #expect(machine.quiet() == wider)
    }

    @Test func BA_10_noTargetNoReservation() {
        let machine = BannerStrip()
        #expect(machine.target(nil) == nil)
        #expect(machine.quiet() == nil)
    }

    @Test("BA-5, #3389: while held no strip is reserved or released, including a quiet period queued before it")
    func BA_5_noTransitionWhileHeld() {
        var held = false
        let machine = BannerStrip(initial: strip) { held }
        #expect(machine.reserved == strip && machine.stable)
        held = true
        #expect(!machine.stable)
        #expect(machine.target(nil) == strip, "release held while full-screen ad covers the scene")
        #expect(machine.quiet() == strip, "a quiet period during the hold does not release")
        held = false
        #expect(machine.stable)
        machine.scrolled()
        #expect(!machine.stable && machine.reserved == strip, "fresh quiet period at presentation end")
        #expect(machine.quiet() == nil, "pending release applies after the quiet period")
    }

    @Test("BA-5, #3389: a strip targeted while held waits until the hold ends and its quiet period passes")
    func BA_5_reservationQueuedWhileHeldWaitsForEndAndQuietPeriod() {
        var held = true
        let machine = BannerStrip { held }
        #expect(machine.target(strip) == nil, "nothing is reserved while held")
        #expect(machine.quiet() == nil)
        held = false
        machine.scrolled()
        #expect(machine.reserved == nil)
        #expect(machine.quiet() == strip)
    }
}

/// The banner decision (plans/issue-3246.md "Banner decision"; specs/issue-3246.md BA-3 to BA-9; ported from the
/// Android `BannerDecisionTest`): one pure function of every input.
struct BannerLoadDecisionTests {
    typealias Inputs = BannerLoadDecision.Inputs
    static let a = Strip(width: 361, height: 56)
    static let b = Strip(width: 600, height: 90)

    /// Everything allows a request at `a` now.
    static let open = Inputs(reserved: a, slotMatches: true, eligible: true, wanted: true, covered: false,
                             widthStates: [:], load: .none, requestNotBefore: nil, now: 10_000)

    static func with(_ change: (inout Inputs) -> Void) -> Inputs {
        var inputs = open
        change(&inputs)
        return inputs
    }

    @Test func recoveryOpensAtAnEligibleReportBeforeReservation() {
        let a = Self.a, b = Self.b
        let cooldown: [Int: BannerLoadDecision.WidthState] = [a.width: .coolingDown(until: 10_000)]
        func cooling(_ change: (inout Inputs) -> Void = { _ in }) -> Inputs {
            Self.with { inputs in
                inputs.widthStates = cooldown
                change(&inputs)
            }
        }
        let cases: [(String, Inputs, Strip?, Int?)] = [
            ("before deadline", cooling { $0.now -= 1 }, a, nil),
            ("deadline without reservation", cooling { $0.reserved = nil; $0.slotMatches = false }, a, a.width),
            ("covered", cooling { $0.covered = true }, a, nil),
            ("ineligible", cooling { $0.eligible = false }, a, nil),
            ("hidden", cooling { $0.wanted = false }, a, nil),
            ("different width", cooling(), b, nil),
            ("no slot", cooling(), nil, nil),
        ]
        for (name, inputs, slot, width) in cases {
            #expect(BannerLoadDecision.recoveryWidth(inputs, slot: slot) == width, "\(name)")
        }
        #expect(!BannerLoadDecision.wantsStrip(wanted: true, slot: a, widthStates: cooldown))
        #expect(BannerLoadDecision.decide(cooling()) == .hide, "the deadline alone cannot start a request")
        #expect(BannerLoadDecision.decide(cooling { $0.eligible = false }) == .discard)
        #expect(BannerLoadDecision.decide(cooling { $0.reserved = b }) == .request(b))

        func ready(_ change: (inout Inputs) -> Void = { _ in }) -> Inputs {
            Self.with { inputs in
                inputs.widthStates = [a.width: .retryAvailable]
                change(&inputs)
            }
        }
        #expect(BannerLoadDecision.wantsStrip(wanted: true, slot: a, widthStates: ready().widthStates))
        #expect(BannerLoadDecision.decide(ready { $0.reserved = nil; $0.slotMatches = false }) == .hide)
        #expect(BannerLoadDecision.decide(ready { $0.slotMatches = false }) == .hide)
        #expect(BannerLoadDecision.decide(ready { $0.covered = true }) == .hide)
        #expect(BannerLoadDecision.decide(ready { $0.requestNotBefore = 10_001 }) == .wait(10_001))
        #expect(BannerLoadDecision.decide(ready()) == .request(a))
        #expect(BannerLoadDecision.decide(ready { $0.load = .loaded(a) }) == .show(a))
    }

    @Test func theDecisionTable() {
        let a = Self.a, b = Self.b
        let cases: [(String, Inputs, BannerLoadDecision.Action)] = [
            ("everything holds: request the reserved width", Self.open, .request(a)),
            ("no reserved strip", Self.with { $0.reserved = nil }, .hide),
            ("BA-7: the slot went (a fling keeps the strip)", Self.with { $0.slotMatches = false }, .hide),
            ("not wanted (delay, page, full-screen ad)", Self.with { $0.wanted = false }, .hide),
            ("covered (keyboard, sheet, menu, editing)", Self.with { $0.covered = true }, .hide),
            ("BA-4: the width got a no-fill", Self.with { $0.widthStates = [a.width: .noFill] }, .hide),
            ("BA-9: another width's no-fill does not block", Self.with { $0.widthStates = [b.width: .noFill] }, .request(a)),
            ("CODEX-3269-12: the width's no-fill blocks it at another height",
             Self.with { $0.reserved = Strip(width: 361, height: 90); $0.widthStates = [361: .noFill] }, .hide),
            ("spacing: wait until the deadline", Self.with { $0.requestNotBefore = 12_000 }, .wait(12_000)),
            ("spacing: the deadline passed", Self.with { $0.requestNotBefore = 10_000 }, .request(a)),
            ("loading its width: inert", Self.with { $0.load = .loading(a) }, .hide),
            ("loaded its width: show", Self.with { $0.load = .loaded(a) }, .show(a)),
            ("loaded, spacing not passed: still show", Self.with { $0.load = .loaded(a); $0.requestNotBefore = 99_000 }, .show(a)),
            ("loaded, covered: hide, keep it", Self.with { $0.load = .loaded(a); $0.covered = true }, .hide),
            ("loaded, slot went: hide, keep it", Self.with { $0.load = .loaded(a); $0.slotMatches = false }, .hide),
            ("loaded, not wanted: hide, keep it", Self.with { $0.load = .loaded(a); $0.wanted = false }, .hide),
            ("BA-9: loaded another width: request this one", Self.with { $0.load = .loaded(b) }, .request(a)),
            ("BA-9: loading another width: request this one", Self.with { $0.load = .loading(b) }, .request(a)),
            ("BA-9: another width loaded, spacing: wait", Self.with { $0.load = .loaded(b); $0.requestNotBefore = 12_000 }, .wait(12_000)),
            ("back to a no-fill width from a loaded one", Self.with { $0.load = .loaded(b); $0.widthStates = [a.width: .noFill] }, .hide),
            ("back to a no-fill width from a loading one", Self.with { $0.load = .loading(b); $0.widthStates = [a.width: .noFill] }, .hide),
            ("covered while a request waits for the spacing", Self.with { $0.covered = true; $0.requestNotBefore = 12_000 }, .hide),
            ("slot went while a request waits", Self.with { $0.slotMatches = false; $0.requestNotBefore = 12_000 }, .hide),
            ("not eligible with a banner: discard", Self.with { $0.eligible = false; $0.load = .loaded(a) }, .discard),
            ("not eligible while loading: discard", Self.with { $0.eligible = false; $0.load = .loading(a) }, .discard),
            ("not eligible after a no-fill: discard, forgetting it", Self.with { $0.eligible = false; $0.widthStates = [a.width: .noFill] }, .discard),
            ("not eligible, nothing held: hide", Self.with { $0.eligible = false }, .hide),
        ]
        let wrong = cases.compactMap { name, inputs, action in
            let actual = BannerLoadDecision.decide(inputs)
            return actual == action ? nil : "\(name): expected \(action), got \(actual)"
        }
        #expect(wrong == [])
    }

    /// Every combination of the boolean conditions: a request or a show needs all of them, any one missing hides.
    @Test func anyMissingConditionHides() {
        let a = Self.a
        for slot in [true, false] {
            for eligible in [true, false] {
                for wanted in [true, false] {
                    for covered in [true, false] {
                        for noFill in [true, false] {
                            for load in [BannerLoadDecision.Load.none, .loaded(a)] {
                                let inputs = Self.with {
                                    $0.slotMatches = slot; $0.eligible = eligible; $0.wanted = wanted; $0.covered = covered
                                    $0.widthStates = noFill ? [a.width: .noFill] : [:]; $0.load = load
                                }
                                let allHold = slot && eligible && wanted && !covered && !noFill
                                let expected: BannerLoadDecision.Action =
                                    if !eligible && (load != .none || noFill) { .discard }
                                    else if !allHold { .hide }
                                    else if load == .loaded(a) { .show(a) }
                                    else { .request(a) }
                                #expect(BannerLoadDecision.decide(inputs) == expected, "\(inputs)")
                            }
                        }
                    }
                }
            }
        }
    }

    @Test func aStripIsWantedUnlessItsWidthGotANoFill() {
        #expect(BannerLoadDecision.wantsStrip(wanted: true, slot: Self.a, widthStates: [Self.b.width: .noFill]))
        #expect(!BannerLoadDecision.wantsStrip(wanted: true, slot: Self.a, widthStates: [Self.a.width: .noFill]))
        #expect(!BannerLoadDecision.wantsStrip(wanted: false, slot: Self.a, widthStates: [:]))
        #expect(BannerLoadDecision.wantsStrip(wanted: true, slot: nil, widthStates: [Self.a.width: .noFill]), "no slot: the layout decides")
    }
}
