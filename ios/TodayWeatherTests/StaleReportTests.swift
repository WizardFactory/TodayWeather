import Foundation
import SwiftUI
import Testing
import TWDomain
import UIKit
@testable import TodayWeather

/// A report the shell gave the banner stands only until its layout changes (#3383, CODEX-3387-8, #3394;
/// specs/issue-3246.md BA-3, BA-6, BA-7). A body's inputs reach the probe in SwiftUI's update and settle at the layout
/// that follows (`ShellWindowProbe`); a probe out of its window or in a backgrounded/inactive scene has no
/// foreground-active layout. Between the delivery (or a quiet-task change of `StripReservation.reserved` outside a
/// body) and that layout the banner's clock, Remote Config and UMP still run. Whatever takes the permission away (a
/// page over the tabs, the keyboard, a window with no slot, another layout's menu measurement, the quiet task changing
/// `reserved`, the probe leaving its window, its scene leaving the foreground, a new owner, App Open) takes it away at
/// once: no request starts on the report the layout no longer stands behind. Only an attached foreground-active layout
/// gives it back.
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

        @Test func aNetworkFailureReleasesTheStripAndTheReturningLayoutReservesItBeforeRetry() throws {
            let probe = try Probe()
            defer { probe.close() }
            let run = probe.run
            run.startAds()
            probe.update()
            let width = Self.narrow.width
            try #require(probe.state.reported == Self.narrow && probe.state.requests == [width])

            run.adapter.fail(.network)
            probe.update()
            #expect(probe.state.reserved == nil && probe.state.reported == nil)
            #expect(!probe.state.wanted && !probe.state.shown)

            let scene = probe.window.windowScene
            probe.notifications.post(name: UIScene.willDeactivateNotification, object: scene)
            run.clock.advance(120_000)
            probe.deliver()
            probe.layout()
            #expect(probe.state.requests == [width] && !probe.state.wanted)
            probe.notifications.post(name: UIScene.didActivateNotification, object: scene)
            probe.layout()
            #expect(probe.state.wanted && probe.state.reported == nil)
            #expect(probe.state.requests == [width], "the returning layout has not laid out the new reservation yet")

            probe.update()
            #expect(probe.state.reserved == Self.narrow && probe.state.reported == Self.narrow)
            #expect(probe.state.requests == [width, width])
            run.adapter.load()
            probe.update()
            #expect(probe.state.shown)
        }

        /// One shell's ads and strip decision over the app's probe, in a window of its own: the test gives the probe a
        /// body's inputs as SwiftUI's update does, and lays it out when it chooses.
        @MainActor final class Probe {
            let bench: Bench
            let probe = ShellWindowProbe.ProbeView()
            let window: UIWindow
            let notifications = NotificationCenter()
            var run: Shells.Run { bench.run }
            /// The menu's measurement the bodies carry: nil, their own.
            var measuredFor: Basis?

            init() throws {
                bench = Bench(clock: Shells.Clock(), loads: false, pages: true, window: .phone, every: false)
                let scene = try #require(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
                window = UIWindow(windowScene: scene)
                window.frame = CGRect(origin: .zero, size: Window.stage)
                window.isHidden = false
                probe.notificationCenter = notifications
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
            /// The probe's scene leaves foreground-active (app switcher, Control Center, system alert).
            case willDeactivate
            /// The probe's scene enters the background.
            case background
            /// Another window owns the banner.
            case owner
            /// An ordinary return presents an App Open ad.
            case appOpen

            var testDescription: String { rawValue }

            @MainActor func apply(_ probe: Probe) {
                let run = probe.run
                let scene = probe.window.windowScene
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
                case .willDeactivate:
                    probe.notifications.post(name: UIScene.willDeactivateNotification, object: scene)
                case .background:
                    probe.notifications.post(name: UIScene.willDeactivateNotification, object: scene)
                    probe.notifications.post(name: UIScene.didEnterBackgroundNotification, object: scene)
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

            /// The probe back in its foreground-active window, laid out: the requests by then. Only a probe that left
            /// its window or foreground-active scene with nothing else changed gets the 468 request; every other input
            /// keeps it from the layout's report.
            @MainActor func then(_ probe: Probe) -> [Int] {
                let scene = probe.window.windowScene
                switch self {
                case .detach, .pageWhileDetached:
                    probe.window.addSubview(probe.probe)
                case .willDeactivate:
                    probe.notifications.post(name: UIScene.didActivateNotification, object: scene)
                case .background:
                    probe.notifications.post(name: UIScene.willEnterForegroundNotification, object: scene)
                    probe.notifications.post(name: UIScene.didActivateNotification, object: scene)
                default: break
                }
                probe.layout()
                switch self {
                case .detach, .willDeactivate, .background: return [narrow.width, wide.width]
                default: return [narrow.width]
                }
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

        // MARK: #3394: quiet-task release/reserve and background/foreground

        /// What can run `TwAds.evaluate()` in the interval between a quiet-task release and the next SwiftUI body.
        enum QuietGapTrigger: String, CaseIterable, Sendable, CustomTestStringConvertible {
            /// UMP privacy form closes after the spacing deadline has passed.
            case consent
            /// UMP privacy form closes (re-arming the spacing timer), then the spacing deadline fires.
            case consentThenSpacing
            /// Remote Config re-enables the banner after the spacing deadline has passed.
            case remoteConfig
            /// Remote Config re-enables the banner (re-arming the spacing timer), then the spacing deadline fires.
            case remoteConfigThenSpacing

            var testDescription: String { rawValue }
        }

        @MainActor private final class ObservationBox {
            var fired = false
            var requestsInGap: [Int] = []
        }

        /// #3394 (case 1): on the hosted shell, `StripReservation`'s quiet task releases the strip outside a SwiftUI
        /// body, and consent, Remote Config or the spacing deadline runs before the next body. The report is withdrawn
        /// synchronously at the release, so no request starts at the released strip's width; the next body lays out the
        /// released state, re-reserves the strip once permitted again, and requests only after that strip is laid out.
        @Test("#3394: on the hosted shell, a quiet-task release withdraws the report synchronously before consent, Remote Config or spacing runs",
              arguments: QuietGapTrigger.allCases)
        func quietTaskReleaseOnHostedShellStopsRequestsBeforeTheNextBody(_ trigger: QuietGapTrigger) async throws {
            let run = try await Self.primed()
            defer { run.close() }
            run.reservation.touchDown()
            switch trigger {
            case .consent, .consentThenSpacing: run.apply(.form(true))
            case .remoteConfig, .remoteConfigThenSpacing: run.config.publish(banner: false)
            }
            try await Self.pause(run, 100)
            try #require(run.reservation.reserved == Self.wide && !run.monetization.bannerWanted
                             && run.log.lastReport?.reserved == Self.wide && run.log.lastReport?.covered == false,
                         "\(trigger): finger holds the 468 strip while target is nil: \(run.banner())")
            let box = ObservationBox()
            withObservationTracking {
                _ = run.reservation.reserved
            } onChange: {
                MainActor.assumeIsolated {
                    box.fired = true
                    switch trigger {
                    case .consent:
                        run.clock.advance(TwAds.spacingMs)
                        run.apply(.form(false))
                    case .consentThenSpacing:
                        run.apply(.form(false))
                        run.clock.advance(TwAds.spacingMs)
                    case .remoteConfig:
                        run.clock.advance(TwAds.spacingMs)
                        run.config.publish(banner: true)
                    case .remoteConfigThenSpacing:
                        run.config.publish(banner: true)
                        run.clock.advance(TwAds.spacingMs)
                    }
                    box.requestsInGap = run.log.requests
                }
            }
            run.reservation.touchUp()
            for _ in 0..<80 where !box.fired { try await Task.sleep(for: .milliseconds(25)) }
            #expect(box.fired, "\(trigger): the quiet task released the strip")
            #expect(box.requestsInGap == [Self.narrow.width],
                    "\(trigger): no 468 request between the quiet-task release and the next body: \(box.requestsInGap)")
            try await Self.settle(run)
            #expect(run.reservation.reserved == Self.wide && run.log.requests == [Self.narrow.width, Self.wide.width],
                    "\(trigger): after the next attached layouts re-reserve 468, it requests once: \(run.banner())")
            run.checkLog("quiet-task release (\(trigger))")
        }

        /// #3394 (case 1, pure spacing deadline after quiet-task release): on the probe without SwiftUI, the spacing
        /// timer was already armed when the quiet task released the strip; at the quiet-task release (before any next
        /// body or layout pass runs), the spacing deadline fires and starts no request.
        @Test("#3394: spacing deadline arriving after quiet-task release and before the next body starts no request")
        func quietTaskReleaseStopsPendingSpacingTimerBeforeNextBody() async throws {
            let probe = try Probe()
            defer { probe.close() }
            try probe.prime()
            // Flush the new UIWindow's initial RunLoop layout pass before testing the pre-body quiet interval.
            try await Task.sleep(for: .milliseconds(50))
            probe.run.reservation.touchDown()
            probe.run.config.publish(banner: false)
            probe.update()
            try #require(probe.state.reserved == Self.wide && !probe.state.wanted,
                         "finger holds 468 while target is nil: \(probe.state)")
            let box = ObservationBox()
            withObservationTracking {
                _ = probe.run.reservation.reserved
            } onChange: {
                MainActor.assumeIsolated {
                    box.fired = true
                    probe.run.clock.advance(TwAds.spacingMs)
                    box.requestsInGap = probe.state.requests
                }
            }
            probe.run.reservation.touchUp()
            // Re-enable before the quiet timer ends (without delivering a new body) so the spacing wait timer is armed.
            probe.run.config.publish(banner: true)
            for _ in 0..<80 where !box.fired { try await Task.sleep(for: .milliseconds(25)) }
            #expect(box.fired, "quiet task released the strip")
            #expect(box.requestsInGap == [Self.narrow.width],
                    "spacing timer after quiet-task release starts no request before the next body: \(box.requestsInGap)")
            // Next bodies lay out the release, re-reserve 468, and lay out 468 before requesting it.
            probe.update()
            #expect(probe.state.reserved == Self.wide && probe.state.requests == [Self.narrow.width, Self.wide.width],
                    "re-reserved and laid out, 468 is requested: \(probe.state)")
            probe.run.checkLog("quiet-task release with pending spacing timer")
        }

        /// #3394 (case 1, quiet-task reserve outside a body): `StripReservation`'s quiet task reserves a strip from
        /// `nil` outside a SwiftUI body; the report is withdrawn synchronously, no request starts before a body lays
        /// out the new strip (even if a stale pre-body layout pass runs), and the next body's layout requests it.
        @Test("#3394: a quiet-task reserve outside a body withdraws the report and waits for a layout of the reserved strip")
        func quietTaskReserveOutsideBodyWithdrawsReportUntilNextBodyLayout() async throws {
            let probe = try Probe()
            defer { probe.close() }
            probe.run.config.publish(banner: false)
            probe.run.startAds()
            probe.update()
            try #require(probe.state.reserved == nil && probe.state.requests.isEmpty && !probe.state.wanted,
                         "starts with no strip while banner is off: \(probe.state)")
            probe.run.reservation.touchDown()
            probe.run.config.publish(banner: true)
            probe.update()
            try #require(probe.state.reserved == nil && probe.state.slot == Self.narrow && probe.state.wanted
                             && probe.state.requests.isEmpty,
                         "finger holds nil while target is 361: \(probe.state)")
            let eventsBeforeQuiet = probe.run.log.events.count
            probe.run.reservation.touchUp()
            for _ in 0..<80 where probe.run.reservation.reserved == nil { try await Task.sleep(for: .milliseconds(25)) }
            try #require(probe.run.reservation.reserved == Self.narrow, "quiet task reserved 361 outside a body")
            // Spacing, Remote Config and consent before the next body start no request.
            probe.run.clock.advance(TwAds.spacingMs)
            probe.run.config.publish(banner: true)
            probe.run.apply(.form(true))
            probe.run.apply(.form(false))
            #expect(probe.state.requests.isEmpty, "no request before the next body lays out 361: \(probe.state)")
            // A layout pass with the pre-release body still sees the withdrawn decision re-report laid: nil and starts
            // no request (proving the quiet-task reserve withdrew the standing report in StripDecision).
            probe.probe.setNeedsLayout()
            probe.layout()
            #expect(probe.run.log.events.count > eventsBeforeQuiet,
                    "withdrawal cleared StripDecision's standing report on quiet-task reserve")
            #expect(probe.state.requests.isEmpty, "pre-body layout does not request an unlaid strip: \(probe.state)")
            // Once the next body lays out 361, its layout requests it.
            probe.update()
            #expect(probe.state.requests == [Self.narrow.width],
                    "next body laying out 361 requests it: \(probe.state)")
            probe.run.checkLog("quiet-task reserve outside body")
        }

        /// #3394 (case 2): on the hosted shell, the scene goes to the background with the spacing deadline pending.
        /// Neither the spacing deadline, Remote Config, consent, a background layout pass (multitasking snapshot), nor
        /// `willEnterForeground` starts a request. When `didActivateNotification` arrives, `ProbeView` triggers its own
        /// layout (`setNeedsLayout()`) so the report restores and requests even when SwiftUI produces no new body.
        @Test("#3394: on the hosted shell, background withdraws the report until the scene is active and laid out again")
        func backgroundOnHostedShellStopsWaitingRequestUntilActiveAndLaidOut() async throws {
            let run = try await Self.primed()
            defer { run.close() }
            let probe = try #require(BannerLayoutTests.probe(in: run.hosted.window))
            let scene = try #require(run.hosted.window.windowScene)
            let center = NotificationCenter()
            probe.notificationCenter = center

            center.post(name: UIScene.willDeactivateNotification, object: scene)
            center.post(name: UIScene.didEnterBackgroundNotification, object: scene)

            run.clock.advance(TwAds.spacingMs)
            #expect(run.log.requests == [Self.narrow.width], "no request on spacing deadline in background: \(run.banner())")
            run.config.publish(banner: true)
            run.apply(.form(true))
            run.apply(.form(false))
            #expect(run.log.requests == [Self.narrow.width], "no request on Remote Config or consent in background: \(run.banner())")

            // A layout pass while backgrounded (e.g. multitasking snapshot) must not restore the report.
            probe.setNeedsLayout()
            probe.layoutIfNeeded()
            #expect(run.log.requests == [Self.narrow.width], "background layout does not restore the report: \(run.banner())")

            // Foreground-inactive (`willEnterForeground`) is not active yet.
            center.post(name: UIScene.willEnterForegroundNotification, object: scene)
            probe.setNeedsLayout()
            probe.layoutIfNeeded()
            #expect(run.log.requests == [Self.narrow.width], "willEnterForeground alone does not restore the report: \(run.banner())")

            // Scene becomes foreground-active: still withdrawn until UIKit runs the layout triggered by setNeedsLayout().
            center.post(name: UIScene.didActivateNotification, object: scene)
            run.config.publish(banner: true)
            #expect(run.log.requests == [Self.narrow.width], "active without layout yet starts no request: \(run.banner())")

            // No SwiftUI state changed and no manual `run.layout()` call: UIKit flushes `ProbeView.setNeedsLayout()`.
            for _ in 0..<40 where run.log.requests.count < 2 { try await Task.sleep(for: .milliseconds(25)) }
            #expect(run.log.requests == [Self.narrow.width, Self.wide.width],
                    "active layout triggered by didActivate restores the report and requests 468: \(run.banner())")
            run.checkLog("background and foreground return on hosted shell")
        }

        /// #3394 (completion criterion 3): a loaded banner that still fits after a background/foreground cycle shows
        /// again from the foreground-active layout with no new request, even when an evaluation ran in the background
        /// and hid it while withdrawn.
        @Test("#3394: after returning from background, a loaded banner that still fits shows without a new request")
        func loadedBannerReturnsFromBackgroundWithoutANewRequest() async throws {
            let run = Shells.Run(clock: Shells.Clock(), loads: true, pages: true)
            try run.start()
            defer { run.close() }
            try await Self.settle(run)
            try #require(run.log.requests == [Self.narrow.width] && run.monetization.bannerShown
                             && run.reservation.reserved == Self.narrow,
                         "361 loaded and shown before background: \(run.banner())")
            let probe = try #require(BannerLayoutTests.probe(in: run.hosted.window))
            let scene = try #require(run.hosted.window.windowScene)
            let center = NotificationCenter()
            probe.notificationCenter = center

            // Cycle 1: background with an evaluation in background (hides the banner while keeping the loaded creative,
            // and must stay hidden when the cover clears while still backgrounded).
            center.post(name: UIScene.willDeactivateNotification, object: scene)
            center.post(name: UIScene.didEnterBackgroundNotification, object: scene)
            run.clock.advance(TwAds.spacingMs)
            run.monetization.coverBanner(true)
            run.monetization.coverBanner(false)
            #expect(!run.monetization.bannerShown, "stays hidden when evaluated in background: \(run.banner())")
            #expect(run.log.requests == [Self.narrow.width], "no new request in background: \(run.banner())")

            center.post(name: UIScene.willEnterForegroundNotification, object: scene)
            center.post(name: UIScene.didActivateNotification, object: scene)
            for _ in 0..<40 where !run.monetization.bannerShown { try await Task.sleep(for: .milliseconds(25)) }
            #expect(run.monetization.bannerShown, "loaded banner shows again after foreground return: \(run.banner())")
            #expect(run.log.requests == [Self.narrow.width], "no new request on foreground return: \(run.banner())")
            #expect(run.reservation.reserved == Self.narrow, "strip stayed reserved: \(run.banner())")
            try await Self.pause(run, 50)
            #expect(run.hosted.element("shell-banner-strip") != nil, "strip remains on screen for the loaded banner")

            // Cycle 2: plain background and foreground return with no intervening trigger.
            center.post(name: UIScene.willDeactivateNotification, object: scene)
            center.post(name: UIScene.didEnterBackgroundNotification, object: scene)
            center.post(name: UIScene.willEnterForegroundNotification, object: scene)
            center.post(name: UIScene.didActivateNotification, object: scene)
            try await Task.sleep(for: .milliseconds(100))
            #expect(run.monetization.bannerShown && run.log.requests == [Self.narrow.width]
                        && run.hosted.element("shell-banner-strip") != nil,
                    "still shown with no new request after plain return: \(run.banner())")
            run.checkLog("loaded banner returns from background")
        }

        /// #3394 (multi-scene iPad): scene lifecycle notifications are scoped to `window?.windowScene`. Another scene
        /// leaving the foreground does not withdraw this scene's report, and another scene activating does not restore
        /// a backgrounded scene's report.
        @Test("#3394: another scene's background or activation does not affect this scene's report")
        func multiSceneIsolation() throws {
            let probe = try Probe()
            defer { probe.close() }
            try probe.prime()
            let scene = try #require(probe.window.windowScene)
            let otherScene = NSObject()

            // Another scene deactivates and backgrounds: this scene's report still stands.
            probe.notifications.post(name: UIScene.willDeactivateNotification, object: otherScene)
            probe.notifications.post(name: UIScene.didEnterBackgroundNotification, object: otherScene)
            probe.run.clock.advance(TwAds.spacingMs)
            #expect(probe.state.requests == [Self.narrow.width, Self.wide.width],
                    "another scene going to background must not withdraw this scene's report: \(probe.state)")

            // Now prepare a new pending spacing request and background THIS scene; another scene activating must not
            // restore this scene's report.
            probe.run.apply(.window(.phone))
            probe.update()
            try #require(probe.state.reserved == Self.narrow && probe.state.requests == [Self.narrow.width, Self.wide.width],
                         "361 reserved and waiting for spacing: \(probe.state)")
            probe.notifications.post(name: UIScene.willDeactivateNotification, object: scene)
            probe.notifications.post(name: UIScene.didEnterBackgroundNotification, object: scene)
            probe.run.clock.advance(TwAds.spacingMs)
            probe.notifications.post(name: UIScene.didActivateNotification, object: otherScene)
            probe.probe.setNeedsLayout()
            probe.layout()
            #expect(probe.state.requests == [Self.narrow.width, Self.wide.width],
                    "another scene activating must not restore this backgrounded scene: \(probe.state)")

            // This scene activates and lays out: now 361 is requested.
            probe.notifications.post(name: UIScene.didActivateNotification, object: scene)
            probe.layout()
            #expect(probe.state.requests == [Self.narrow.width, Self.wide.width, Self.narrow.width],
                    "this scene activating and laying out restores its report: \(probe.state)")
        }

        /// #3394 (initial attachment while inactive or backgrounded): attaching the probe to a window whose scene is
        /// already `.background` or `.foregroundInactive` withdraws immediately and skips layout until activation.
        @Test("#3394: attaching to a scene that is already backgrounded or inactive withholds reports until activation",
              arguments: [UIScene.ActivationState.background, .foregroundInactive])
        func initialAttachmentWhileSceneNotForegroundActive(_ state: UIScene.ActivationState) throws {
            let probe = try Probe()
            defer { probe.close() }
            let scene = try #require(probe.window.windowScene)

            // Detach, simulate attaching while the scene is already not foreground-active.
            probe.probe.removeFromSuperview()
            probe.probe.sceneActivationState = { _ in state }
            probe.window.addSubview(probe.probe)
            probe.run.startAds()
            probe.deliver()
            probe.layout()
            probe.run.clock.advance(TwAds.spacingMs)
            probe.run.config.publish(banner: true)
            #expect(probe.state.requests.isEmpty && probe.state.reserved == nil,
                    "no report or request while attached to a \(state) scene: \(probe.state)")

            // Once the scene becomes foreground-active and lays out, normal settlement proceeds.
            probe.probe.sceneActivationState = { _ in .foregroundActive }
            probe.notifications.post(name: UIScene.didActivateNotification, object: scene)
            probe.update()
            #expect(probe.state.reserved == Self.narrow && probe.state.requests == [Self.narrow.width],
                    "after activation and layout, 361 is reserved and requested: \(probe.state)")

            // Also verify re-attaching an already-primed probe into a non-active scene keeps the waiting request off.
            probe.run.apply(.window(.wide))
            probe.update()
            try #require(probe.state.reserved == Self.wide && probe.state.requests == [Self.narrow.width],
                         "468 reserved and waiting for spacing: \(probe.state)")
            probe.probe.removeFromSuperview()
            probe.probe.sceneActivationState = { _ in state }
            probe.window.addSubview(probe.probe)
            probe.probe.setNeedsLayout()
            probe.layout()
            probe.run.clock.advance(TwAds.spacingMs)
            #expect(probe.state.requests == [Self.narrow.width],
                    "re-attaching into a \(state) scene keeps the waiting 468 request off: \(probe.state)")
            probe.probe.sceneActivationState = { _ in .foregroundActive }
            probe.notifications.post(name: UIScene.didActivateNotification, object: scene)
            probe.layout()
            #expect(probe.state.requests == [Self.narrow.width, Self.wide.width],
                    "activating and laying out after re-attachment starts the waiting 468 request: \(probe.state)")
        }
    }
}
