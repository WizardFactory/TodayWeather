import Foundation
import SwiftUI
import Testing
import TWDomain
import UIKit
@testable import TodayWeather

/// A report the shell gave the banner stands only until its layout changes (#3383, CODEX-3387-8; specs/issue-3246.md
/// BA-3, BA-6, BA-7). A body's inputs reach the probe in SwiftUI's update and settle at the layout that follows
/// (`ShellWindowProbe`); a probe out of its window has no layout. Between the delivery and that layout the banner's
/// clock, Remote Config and UMP still run. Whatever takes the permission away (a page over the tabs, the keyboard, a
/// window with no slot, another layout's menu measurement, the probe leaving its window, a new owner, App Open) takes it
/// away at once: no request starts on the report the layout no longer stands behind. Only an attached layout gives it
/// back.
///
/// The cases start like a window widened in a 361 pt banner's spacing: 361 requested and still loading, 468 reserved,
/// laid out and reported uncovered, its request waiting for the spacing deadline. Then one input reaches the probe
/// without its layout, the deadline passes, and nothing is requested; the layout that follows decides as that input
/// says.
extension HostedShellTests {
    @MainActor struct StaleReportTests {
        typealias Shells = PageOverTabsWindowTests
        typealias Window = Shells.Window
        typealias Bench = StripDecisionTests.Bench
        typealias Basis = StripDecisionTests.Basis

        static let narrow = Window.phone.slot!
        static let wide = Window.wide.slot!

        /// One shell's ads and strip decision over the app's probe, in a window of its own: the test gives the probe a
        /// body's inputs as SwiftUI's update does, and lays it out when it chooses.
        @MainActor final class Probe {
            let bench: Bench
            let probe = ShellWindowProbe.ProbeView()
            let window: UIWindow
            var run: Shells.Run { bench.run }
            /// The menu's measurement the bodies carry: nil, their own.
            var measuredFor: Basis?

            init() throws {
                bench = Bench(clock: Shells.Clock(), loads: false, pages: true, window: .phone, every: false)
                let scene = try #require(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
                window = UIWindow(windowScene: scene)
                window.frame = CGRect(origin: .zero, size: Window.stage)
                window.isHidden = false
                window.addSubview(probe)
                probe.update(reservation: bench.run.reservation, keyboard: { _ in })
            }

            /// SwiftUI's update with the body of the state now: the probe has its inputs, and no layout ran.
            func deliver() {
                let body = bench.body(measuredFor ?? bench.basis)
                probe.deliver(body.inputs, banner: body.banner, to: bench.decision)
            }

            /// UIKit's layout pass after the update.
            func layout() { probe.layoutIfNeeded() }

            /// Updates and layouts until what a settle changes gives no new body.
            func update() {
                for _ in 0..<8 {
                    let before = (run.reservation.reserved, run.monetization.bannerWanted, run.monetization.bannerShown)
                    deliver()
                    layout()
                    if before == (run.reservation.reserved, run.monetization.bannerWanted, run.monetization.bannerShown) { return }
                }
                Issue.record("the updates do not settle")
            }

            var state: StripDecisionTests.State { bench.state }

            /// 361 requested and loading; the window widened: 468 reserved, laid out and reported uncovered, its request
            /// waiting for the spacing.
            func prime() throws {
                run.startAds()
                update()
                try #require(state.requests == [narrow.width] && state.reserved == narrow, "361 requested: \(state)")
                run.apply(.window(.wide))
                update()
                try #require(state.requests == [narrow.width] && state.reserved == wide && state.slot == wide
                                 && state.reported == wide && !state.covered && state.wanted,
                             "468 reserved and reported, its request waiting for the spacing: \(state)")
            }

            func close() {
                window.isHidden = true
                run.close()
            }
        }

        /// What takes the permission away, reaching the probe without its layout.
        enum Input: String, CaseIterable, Sendable, CustomTestStringConvertible {
            case page
            case keyboard
            /// The window loses its slot (BA-7).
            case noSlot
            /// The text size changes: the body carries the menu measured for the previous one.
            case staleMenu
            /// The probe leaves its window.
            case detach
            /// The probe leaves its window, and a page's body reaches it there.
            case pageWhileDetached
            /// Another window owns the banner.
            case owner
            /// An ordinary return presents an App Open ad.
            case appOpen

            var testDescription: String { rawValue }

            @MainActor func apply(_ probe: Probe) {
                let run = probe.run
                switch self {
                case .page:
                    run.apply(.open)
                    probe.deliver()
                case .keyboard:
                    run.apply(.keyboard(true))
                    probe.deliver()
                case .noSlot:
                    run.apply(.window(.landscape))
                    probe.deliver()
                case .staleMenu:
                    probe.measuredFor = probe.bench.basis
                    run.apply(.text(true))
                    probe.deliver()
                case .detach:
                    probe.probe.removeFromSuperview()
                case .pageWhileDetached:
                    probe.probe.removeFromSuperview()
                    run.apply(.open)
                    probe.deliver()
                case .owner:
                    run.monetization.bannerWindowAppeared(UUID())
                    run.monetization.bannerWindowDisappeared(run.id)
                    probe.deliver()
                case .appOpen:
                    run.apply(.appOpen(true))
                    run.entered()
                    probe.deliver()
                }
            }

            /// The probe back in its window, laid out: the requests by then. Only a probe that left its window, with
            /// nothing else changed, gets the 468 request; every other input keeps it from the layout's report.
            @MainActor func then(_ probe: Probe) -> [Int] {
                switch self {
                case .detach, .pageWhileDetached:
                    probe.window.addSubview(probe.probe)
                default: break
                }
                probe.layout()
                return self == .detach ? [narrow.width, wide.width] : [narrow.width]
            }
        }

        /// What can start the waiting request before the layout.
        enum Trigger: String, CaseIterable, Sendable, CustomTestStringConvertible {
            /// The spacing deadline passes.
            case spacing
            /// The deadline passes, then Remote Config publishes the banner's switch again.
            case remoteConfig
            /// The deadline passes, then UMP's privacy options form opens and closes.
            case privacyForm

            var testDescription: String { rawValue }

            @MainActor func apply(_ probe: Probe) {
                let run = probe.run
                run.clock.advance(TwAds.spacingMs)
                switch self {
                case .spacing: break
                case .remoteConfig: run.config.publish(banner: true)
                case .privacyForm:
                    run.apply(.form(true))
                    run.apply(.form(false))
                }
            }
        }

        @Test("CODEX-3387-8: an input that takes the permission away reaches the probe without its layout, the spacing deadline (and Remote Config or UMP) passes, and nothing is requested",
              arguments: Input.allCases, Trigger.allCases)
        func nothingIsRequestedOnAReportItsLayoutNoLongerStandsBehind(_ input: Input, _ trigger: Trigger) throws {
            let probe = try Probe()
            defer { probe.close() }
            try probe.prime()
            input.apply(probe)
            trigger.apply(probe)
            #expect(probe.state.requests == [Self.narrow.width], "\(input), \(trigger): no request before the layout: \(probe.state)")
            #expect(!probe.state.shown, "\(input), \(trigger): nothing shown: \(probe.state)")
            let expected = input.then(probe)
            #expect(probe.state.requests == expected, "\(input), \(trigger): the layout decides as the input says: \(probe.state)")
        }

        /// One shell hosted as `RootView` draws it, paused until its strip is reserved and laid out.
        static func settle(_ run: Shells.Run) async throws {
            try await pause(run, 60)
            for _ in 0..<80 where !run.reservation.stable { try await pause(run, 25) }
            try await pause(run, 70)
            try await pause(run, 70)
        }

        static func pause(_ run: Shells.Run, _ ms: Int) async throws {
            try await Task.sleep(for: .milliseconds(ms))
            run.layout()
        }

        /// The hosted shell with 361 requested and 468 reserved, laid out and reported uncovered, its request waiting
        /// for the spacing.
        static func primed() async throws -> Shells.Run {
            let run = Shells.Run(clock: Shells.Clock(), loads: false, pages: true)
            try run.start()
            try await settle(run)
            try #require(run.log.requests == [narrow.width] && run.reservation.reserved == narrow, "361 requested: \(run.banner())")
            run.apply(.window(.wide))
            try await settle(run)
            let report = try #require(run.log.lastReport)
            try #require(run.log.requests == [narrow.width] && run.reservation.reserved == wide && report.slot == wide
                             && report.reserved == wide && !report.covered,
                         "468 reserved and reported, its request waiting for the spacing: \(run.banner())")
            return run
        }

        /// The reviewer's sequence (CODEX-3387-8) on the hosted shell: a page's body reaches the window's probe as
        /// SwiftUI's update gives it, the spacing deadline passes before UIKit lays the probe out, and nothing is
        /// requested. The layout reports the strip covered; the page's close requests it.
        @Test("CODEX-3387-8: on the hosted shell, a page's body delivered to the attached probe takes the permission away before the layout")
        func aPageDeliveredToTheAttachedProbeStopsTheWaitingRequest() async throws {
            let run = try await Self.primed()
            defer { run.close() }
            let probe = try #require(BannerLayoutTests.probe(in: run.hosted.window))
            let latest = try #require(probe.latest)
            run.apply(.open)
            var inputs = latest.inputs
            inputs.covered = true
            probe.deliver(inputs, banner: latest.banner, to: latest.decision)
            run.clock.advance(TwAds.spacingMs)
            #expect(run.log.requests == [Self.narrow.width], "no request under the page before the layout: \(run.banner())")
            try await Self.settle(run)
            #expect(run.log.requests == [Self.narrow.width] && run.log.lastReport?.covered == true,
                    "the layout reports the strip covered: \(run.banner())")
            run.apply(.close)
            try await Self.settle(run)
            #expect(run.log.requests == [Self.narrow.width, Self.wide.width], "the page's close requests the strip: \(run.banner())")
            run.checkLog("a page delivered to the attached probe")
        }

        /// The reviewer's sequence with the hosted shell's view out of its window: the probe has no layout, the
        /// spacing deadline passes, and nothing is requested; back in the window, its layout gives the permission back.
        @Test("CODEX-3387-8: on the hosted shell, the probe leaving its window takes the permission away until a layout in it")
        func theProbeLeavingItsWindowStopsTheWaitingRequest() async throws {
            let run = try await Self.primed()
            defer { run.close() }
            let view: UIView = run.hosted.host.view
            view.removeFromSuperview()
            #expect(BannerLayoutTests.probe(in: view)?.window == nil, "the probe is out of its window")
            run.clock.advance(TwAds.spacingMs)
            #expect(run.log.requests == [Self.narrow.width], "no request without the window: \(run.banner())")
            try await Task.sleep(for: .milliseconds(100))
            #expect(run.log.requests == [Self.narrow.width], "nor later: \(run.banner())")
            view.frame = run.hosted.window.bounds
            run.hosted.window.addSubview(view)
            try await Self.settle(run)
            #expect(run.log.requests == [Self.narrow.width, Self.wide.width], "the layout in the window requests the strip: \(run.banner())")
            run.checkLog("the probe out of its window")
        }
    }
}
