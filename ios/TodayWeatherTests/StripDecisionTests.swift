import Foundation
import SwiftUI
import Testing
import TWDomain
@testable import TodayWeather

/// The strip's decision without SwiftUI (#3383, CODEX-3387-6; specs/issue-3246.md BA-3 to BA-7). `StripDecision` is
/// given, in plain calls, the inputs the bodies of `ShellFrame` would give it, over the app's `Monetization` with the
/// fixtures of `PageOverTabsWindowTests` (no window, no view). The model of the view is small: a body reads the
/// external state (the window, the text size, the page, what hides the banner), the menu's last measurement and the
/// reservation; a layout measures the menu for the body it laid out; and whatever a settle changes (the reservation,
/// the banner's `wanted` or `shown`) gives another body.
///
/// The invariant: the settled state follows from the latest body's inputs, the banner's own state and the reservation's
/// timing, not from which bodies were delivered before it. One shell settles every body of each update (the one made
/// before the new layout's menu measurement arrived, and the previous update's body once more, as a layout pass with no
/// new inputs does); the other settles only the bodies that end an update. Both end every update with the same
/// reservation, the same report to the banner and the same requests. A body that was laid out and settled is a state
/// the user had, and what the banner did there stays done: only bodies of one update are interchangeable.
extension HostedShellTests {
    @MainActor struct StripDecisionTests {
        typealias Shells = PageOverTabsWindowTests
        typealias Step = PageOverTabsWindowTests.Step
        typealias Window = PageOverTabsWindowTests.Window

        /// What the menu's height follows in the model: the window's width and the text size.
        struct Basis: Equatable {
            var width: Double
            var large: Bool

            /// The menu block: 60 pt at the regular text size (`Window.regularMenu`); at the large one a height that
            /// leaves `Window.short` no slot, as the menu on screen does.
            var menu: Double { large ? 128 : Window.regularMenu }
        }

        /// What a shell has settled to.
        struct State: Equatable, CustomStringConvertible {
            var reserved: Strip?
            var slot: Strip?
            var reported: Strip?
            var covered: Bool
            var wanted: Bool
            var shown: Bool
            var requests: [Int]

            var description: String {
                func text(_ strip: Strip?) -> String { strip.map { "\($0.width)x\($0.height)" } ?? "none" }
                return "reserved \(text(reserved)) slot \(text(slot)) reported \(text(reported)) covered \(covered) wanted \(wanted) shown \(shown) requests \(requests)"
            }
        }

        /// One shell's ads, reservation and decision, and the model of its view.
        @MainActor final class Bench {
            let run: Shells.Run
            let decision = StripDecision()
            /// Every body is settled, also those a later body of the same update supersedes; otherwise only the last.
            let every: Bool
            /// The menu's measurement the view has, and what it was measured for.
            private var measured: Basis
            private var last: (inputs: StripDecision.Inputs, banner: ShellBanner?)?
            /// The reservation after each settle that changed it.
            private(set) var reservations: [Strip?] = []

            init(clock: Shells.Clock, loads: Bool, pages: Bool, window: Window, every: Bool, noFill: Set<Int> = []) {
                run = Shells.Run(clock: clock, loads: loads, pages: pages, window: window, noFill: noFill)
                self.every = every
                measured = Basis(width: window.size.width, large: false)
            }

            var basis: Basis { Basis(width: run.stage.window.size.width, large: run.stage.type.isAccessibilitySize) }

            /// The body `ShellFrame` evaluates now, with the menu measured for `measure`.
            func body(_ measure: Basis) -> (inputs: StripDecision.Inputs, banner: ShellBanner?) {
                let banner = run.shellBanner()
                let window = run.stage.window.area
                let width = BottomArea.stripWidth(window)
                let hidden = run.keyboardUp || run.shell.menuOpen || !run.shell.popups.isEmpty || run.stage.editing
                    || banner?.covered == true
                return (StripDecision.Inputs(window: window, menuBlock: measure.menu, measured: measure == basis, hidden: hidden,
                                             covered: hidden || run.stage.page, stripWidth: width,
                                             bannerHeight: banner?.height(width) ?? 0, reserved: run.reservation.reserved,
                                             wanted: banner?.wanted ?? false, shown: banner?.shown ?? false), banner)
            }

            private func settle(_ body: (inputs: StripDecision.Inputs, banner: ShellBanner?)) {
                let before = run.reservation.reserved
                decision.settle(body.inputs, banner: body.banner, reservation: run.reservation)
                if run.reservation.reserved != before { reservations.append(run.reservation.reserved) }
                last = body
            }

            /// The body of the state now, with the menu measurement the view has, in one call.
            func settleOnce() { settle(body(measured)) }

            /// One update of the view for the state now. `again`: before it, a layout pass with no new inputs settles the
            /// previous body once more (the reservation's timer has just changed it, and no body has read it yet).
            func update(again: Bool = false) {
                if every, again, let last { settle(last) }
                if measured != basis {
                    // The body made before the new layout measured the menu.
                    if every { settle(body(measured)) }
                    measured = basis
                }
                // What a settle changes gives another body.
                for _ in 0..<8 {
                    let before = (run.reservation.reserved, run.monetization.bannerWanted, run.monetization.bannerShown)
                    settle(body(measured))
                    if before == (run.reservation.reserved, run.monetization.bannerWanted, run.monetization.bannerShown) {
                        // Settled once more, the last body changes nothing and tells the banner nothing.
                        let (told, state) = (run.log.events.count, self.state)
                        if every, let last { settle(last) }
                        #expect(run.log.events.count == told && self.state == state, "a body settled again changes nothing: \(self.state)")
                        return
                    }
                }
                Issue.record("the bodies of one update do not settle")
            }

            var state: State {
                let report = run.log.lastReport
                return State(reserved: run.reservation.reserved, slot: report?.slot, reported: report?.reserved,
                             covered: report?.covered ?? false, wanted: run.monetization.bannerWanted,
                             shown: run.monetization.bannerShown, requests: run.log.requests)
            }
        }

        /// The two shells of a case, on one clock.
        @MainActor final class Pair {
            let clock = Shells.Clock()
            let all: Bench
            let lastOnly: Bench
            var benches: [Bench] { [all, lastOnly] }

            init(loads: Bool, pages: Bool, window: Window, noFill: Set<Int> = []) {
                all = Bench(clock: clock, loads: loads, pages: pages, window: window, every: true, noFill: noFill)
                lastOnly = Bench(clock: clock, loads: loads, pages: pages, window: window, every: false, noFill: noFill)
            }

            func start(_ first: [Step] = []) {
                for bench in benches {
                    bench.run.startAds(first)
                    bench.update()
                }
            }

            func update(again: Bool = false) { benches.forEach { $0.update(again: again) } }

            /// The quiet period of a touch passes in real time, and the reservation's change gives a body.
            func settle() async throws {
                for _ in 0..<80 where !benches.allSatisfy({ !$0.run.reservation.quietPending && ($0.run.reservation.stable || $0.run.presenter.showing) }) {
                    try await Task.sleep(for: .milliseconds(25))
                }
                try await Task.sleep(for: .milliseconds(20))
                update(again: true)
            }

            /// The steps up to a pause reach the view in one update.
            func apply(_ steps: [Step]) async throws {
                var changed = false
                for step in steps {
                    switch step {
                    case .settle:
                        if changed { update() }
                        changed = false
                        try await settle()
                    case .wait(let ms):
                        if changed { update() }
                        changed = false
                        try await Task.sleep(for: .milliseconds(ms))
                        update(again: true)
                    case .advance:
                        // The deadline passes before the view hears of what changed with it.
                        clock.advance(TwAds.spacingMs)
                        changed = true
                    default:
                        benches.forEach { $0.run.apply(step) }
                        if case .appOpen(true) = step { benches.forEach { $0.run.entered() } }
                        changed = true
                    }
                }
                if changed { update() }
            }

            func compare(_ name: String) {
                #expect(all.state == lastOnly.state, "\(name): every body settled \(all.state), only the last of each update \(lastOnly.state)")
            }

            func close() { benches.forEach { $0.run.close() } }
        }

        /// The steps of a row in its updates: each ends at a pause.
        static func updates(_ steps: [Step]) -> [[Step]] {
            var out: [[Step]] = [[]]
            for step in steps {
                out[out.count - 1].append(step)
                switch step {
                case .settle, .wait: out.append([])
                default: break
                }
            }
            return out.filter { !$0.isEmpty }
        }

        @Test("BA-3 to BA-7, CODEX-3387-6: for every sequence of the page table, with a banner that loads and one still loading, with the page and without it, settling every body of an update and settling only its last end each update in the same reservation, report and requests")
        func theSettledStateFollowsTheLatestInputs() async throws {
            // The cases wait for the quiet period of their touches in real time: side by side, not one after another.
            var cases: [Task<Void, Error>] = []
            for row in Shells.Row.paths + Shells.Row.events {
                for (loads, pages) in [(true, true), (true, false), (false, true), (false, false)] {
                    cases.append(Task { @MainActor in try await Self.follow(row, loads: loads, pages: pages) })
                }
            }
            for one in cases { try await one.value }
        }

        static func follow(_ row: Shells.Row, loads: Bool, pages: Bool) async throws {
            let name = "\(row.name), \(pages ? "with" : "without") the page, the banner \(loads ? "loads" : "still loading")"
            let pair = Pair(loads: loads, pages: pages, window: row.window)
            defer { pair.close() }
            pair.start(row.launchPage ? [.open] : [])
            try await pair.settle()
            pair.compare("\(name), at the launch")
            for (index, steps) in updates(row.steps).enumerated() {
                try await pair.apply(steps)
                pair.compare("\(name), update \(index)")
            }
            try await pair.settle()
            pair.clock.advance(TwAds.spacingMs)
            pair.update()
            try await pair.settle()
            pair.compare("\(name), at the end")
            // The shell is where the table's hosted shells end: the last window's strip, told to the banner.
            for bench in pair.benches {
                let which = "\(name), \(bench.every ? "every body" : "the last bodies")"
                let at = bench.run.moment()
                let state = bench.state
                #expect(!at.page && at.covers.isEmpty && at.holds.isEmpty, "\(which): the case ends with the banner free: \(at)")
                #expect(state.reserved == at.slot && state.slot == at.slot && state.reported == at.slot && !state.covered
                            && state.shown == (loads && at.slot != nil),
                        "\(which): the strip of the last window and text size: \(state)")
                if let requests = pages && row.launchPage ? row.paged : row.requests {
                    #expect(state.requests == requests, "\(which): the requests: \(state)")
                }
                bench.run.checkLog(which)
            }
        }

        /// CODEX-3387-6, as `PageOverTabsWindowTests.BA_4_theStripOfAWidthThatGotNoFillDoesNotStayAfterOneUpdate` hosts
        /// it: the wide window's 468 pt strip is reserved, the 361 pt width got no fill, and one update returns to the
        /// short window and the regular text, with the page closing in it or without one. The decision tells the
        /// banner of the 361 pt slot before it asks the reservation for anything, so the reservation changes once.
        @Test("BA-4, CODEX-3387-6: returning in one update to a width that got no fill, the reservation goes from the 468 pt strip to none once, with every body settled or only the last",
              arguments: [true, false])
        func theReservationChangesOnce(_ withPage: Bool) async throws {
            let narrow = try #require(Window.short.slot)
            let wide = try #require(Window.wide.largeTextSlot)
            let pair = Pair(loads: true, pages: withPage, window: .short, noFill: [narrow.width])
            defer { pair.close() }
            pair.start()
            try await pair.settle()
            for bench in pair.benches {
                try #require(bench.state.requests == [narrow.width] && bench.state.reserved == nil && !bench.state.wanted,
                             "the request at \(narrow.width) pt got no fill and its strip went: \(bench.state)")
            }
            try await pair.apply([.window(.wide), .text(true), .settle, .advance, .settle])
            if withPage { try await pair.apply([.open, .settle]) }
            for bench in pair.benches {
                try #require(bench.state.requests == [narrow.width, wide.width] && bench.state.reserved == wide
                                 && bench.state.shown == !withPage && bench.state.covered == withPage,
                             "the \(wide.width) pt strip is reserved with its banner loaded: \(bench.state)")
            }
            let before = pair.benches.map(\.reservations.count)
            try await pair.apply((withPage ? [.close] : []) + [.window(.short), .text(false)])
            for (bench, count) in zip(pair.benches, before) {
                let name = bench.every ? "every body" : "the last bodies"
                #expect(Array(bench.reservations.dropFirst(count)) == [nil], "\(name): the reservation changes once, to none: \(bench.reservations.dropFirst(count))")
                #expect(bench.state.reserved == nil && bench.state.slot == narrow && bench.state.reported == nil && !bench.state.covered
                            && !bench.state.wanted && !bench.state.shown && bench.state.requests == [narrow.width, wide.width],
                        "\(name): no strip, and no request at the width that got no fill: \(bench.state)")
            }
            pair.compare("returning to the width that got no fill")
            try await pair.settle()
            pair.clock.advance(TwAds.spacingMs)
            pair.update()
            pair.compare("after the spacing")
            for bench in pair.benches {
                #expect(bench.state.reserved == nil && bench.state.requests == [narrow.width, wide.width], "nothing follows: \(bench.state)")
                bench.run.checkLog(bench.every ? "every body" : "the last bodies")
            }
        }

        /// One call decides everything: the banner requests inside the report of a laid-out strip, the request gets no
        /// fill inside it, the banner then wants no strip of that width, and the same call releases the strip and tells
        /// the banner so. Nothing of that waits for another body.
        @Test("BA-3, BA-4, CODEX-3387-6: a request that gets no fill inside the report of its strip releases the strip and tells the banner in the same call")
        func oneCallSettlesWhatTheBannersAnswerChanges() async throws {
            let slot = try #require(Window.phone.slot)
            let bench = Bench(clock: Shells.Clock(), loads: true, pages: true, window: .phone, every: false, noFill: [slot.width])
            defer { bench.run.close() }
            bench.run.startAds([.open])
            bench.update()
            try #require(bench.state.reserved == slot && bench.state.reported == slot && bench.state.covered && bench.state.wanted
                             && bench.state.requests.isEmpty,
                         "under a page from launch the tab's strip is reserved and nothing is requested: \(bench.state)")
            // The page closes: the body that lays the strip out with nothing over it.
            bench.run.apply(.close)
            bench.settleOnce()
            #expect(bench.state.requests == [slot.width], "the strip on screen is requested once: \(bench.state)")
            #expect(bench.state.reserved == nil && bench.state.slot == slot && bench.state.reported == nil && !bench.state.covered
                        && !bench.state.wanted && !bench.state.shown,
                    "the strip is released and the banner told, in that call: \(bench.state)")
            // The bodies that follow change nothing.
            let state = bench.state
            bench.update()
            #expect(bench.state == state, "nothing follows: \(bench.state)")
        }

        /// A body whose menu measurement is another layout's decides nothing (CODEX-3387-3, CODEX-3387-7): the
        /// reservation keeps what it has and the banner hears that no strip is laid out.
        @Test("BA-7, CODEX-3387-3: a body with another layout's menu measurement gives the reservation no target and tells the banner of no laid-out strip")
        func aBodyWithAnotherLayoutsMeasurementDecidesNothing() async throws {
            let slot = try #require(Window.short.slot)
            let bench = Bench(clock: Shells.Clock(), loads: true, pages: true, window: .short, every: true)
            defer { bench.run.close() }
            bench.run.startAds([.open])
            bench.update()
            try #require(bench.state.reserved == slot && bench.state.covered && bench.state.requests.isEmpty,
                         "under a page from launch the tab's strip is reserved and nothing is requested: \(bench.state)")
            // The page closes and the text grows: the body before the new measurement, alone.
            bench.run.apply(.close)
            bench.run.apply(.text(true))
            let banner = bench.run.shellBanner()
            let window = Window.short.area
            let stale = StripDecision.Inputs(window: window, menuBlock: Window.regularMenu, measured: false, hidden: false, covered: false,
                                             stripWidth: slot.width, bannerHeight: slot.height, reserved: slot,
                                             wanted: banner?.wanted ?? false, shown: banner?.shown ?? false)
            bench.decision.settle(stale, banner: banner, reservation: bench.run.reservation)
            #expect(bench.state.reserved == slot, "the reservation keeps its strip: \(bench.state)")
            #expect(bench.state.reported == nil && !bench.state.covered && bench.state.requests.isEmpty,
                    "the banner hears of no laid-out strip and requests nothing: \(bench.state)")
            // The layout's own measurement: no slot at the large text, the strip goes, and nothing was requested.
            bench.update()
            #expect(bench.state.reserved == nil && bench.state.slot == nil && bench.state.requests.isEmpty, "no slot at the large text: \(bench.state)")
        }

        /// CODEX-3387-3: a body knows whether the menu's measurement is its own by what the measurement was made with
        /// (`ShellFrame.MenuBasis`). Each input the menu's height follows changes the basis: the text size as the
        /// chrome shows it (sizes above the chrome's largest regular one show as it), the weight, the catalog and the
        /// menu's widths. In the hosted window SwiftUI gives the decision only the body made with the new measurement,
        /// so a basis that missed one of them would not show there.
        @Test("BA-7, CODEX-3387-3, #3395: the menu's basis changes with the text size, the weight, the catalog, the menu's widths and the labels' form, and only with them")
        func theMenuBasisFollowsWhatTheMenuHeightFollows() {
            typealias Basis = ShellFrame.MenuBasis
            let single = FoldDivision.MenuPlacement.single(16...377)
            let base = Basis(textSize: .large, legibilityWeight: .regular, catalog: "ko", placement: single)
            #expect(Basis(textSize: .xLarge, legibilityWeight: .regular, catalog: "ko", placement: single) == base,
                    "a regular size above the chrome's shows as it")
            #expect(Basis(textSize: .large, legibilityWeight: nil, catalog: "ko", placement: single) == base, "no weight is the regular one")
            for (name, other) in [
                ("a smaller regular size", Basis(textSize: .small, legibilityWeight: .regular, catalog: "ko", placement: single)),
                ("an accessibility size", Basis(textSize: .accessibility1, legibilityWeight: .regular, catalog: "ko", placement: single)),
                ("Bold Text", Basis(textSize: .large, legibilityWeight: .bold, catalog: "ko", placement: single)),
                ("another catalog", Basis(textSize: .large, legibilityWeight: .regular, catalog: "de", placement: single)),
                ("another width", Basis(textSize: .large, legibilityWeight: .regular, catalog: "ko", placement: .single(16...484))),
                ("a divided menu", Basis(textSize: .large, legibilityWeight: .regular, catalog: "ko",
                                         placement: .split(16...200, 280...464))),
                ("fewer visible tabs", Basis(textSize: .large, legibilityWeight: .regular, catalog: "ko", placement: single,
                                             tabs: [.search, .forecast, .dailyforecast])),
                // #3395: the labels' form, which those inputs and the screen's scale decide, sets the menu's height.
                ("the short labels", Basis(textSize: .large, legibilityWeight: .regular, catalog: "ko", placement: single, labels: .short)),
                ("the glyphs only", Basis(textSize: .large, legibilityWeight: .regular, catalog: "ko", placement: single, labels: .none)),
                ("another line height", Basis(textSize: .large, legibilityWeight: .regular, catalog: "ko", placement: single, labels: .full, line: 20)),
            ] {
                #expect(other != base, "\(name) changes the basis: \(other)")
            }
            #expect(Basis(textSize: .accessibility1, legibilityWeight: .regular, catalog: "ko", placement: single)
                        != Basis(textSize: .accessibility3, legibilityWeight: .regular, catalog: "ko", placement: single),
                    "each accessibility size is its own")
        }
    }
}
