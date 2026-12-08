import Foundation
import SwiftUI
import Testing
import TWDomain
import UIKit
@testable import TodayWeather

/// A page over the tabs does not change the tab's strip underneath (#3383, specs/issue-3246.md BA-5 to BA-7; AK,
/// 2026-12-08): while it shows, the tab's reservation follows the tab's own plan, as it would without the page. The
/// oracle is the shell without the page. Two shells run side by side on one clock, each with the app's `Monetization`
/// over a fixture UMP/SDK platform and a fixture banner (no network): both get the same window changes (a resize, a
/// rotation into a window with no slot, BA-7), the same hiding inputs of the shell and the tab (a popup the shell shows
/// over everything, S02's editing, the keyboard of a tab's field) and the same touches at the same moments; one of them
/// also opens and closes a page over the tabs, and shows a popup inside it. At every pause the tab's reservation, bottom
/// inset and scroll offset are the same in both, and after the return so are the strip on screen, the banner and its
/// requests; nothing of the banner is drawn or requested while the page shows. Each shell is laid out in a frame of the
/// window's size inside a larger test window, so a window change reaches the shell's size and insets in one update, as
/// a rotation does through `ShellView`.
extension HostedShellTests {
    @MainActor struct PageOverTabsWindowTests {
        /// A window the shell is laid out in, and the strip it can host (nil: none, BA-7) with `bannerHeight`.
        struct Window: Equatable, Sendable, CustomStringConvertible {
            let name: String
            let size: CGSize
            let insets: ShellInsets
            let slot: Strip?

            var description: String { name }

            static let phone = Window(name: "phone", size: CGSize(width: 393, height: 852),
                                      insets: ShellInsets(statusBar: 54, top: 5, bottom: 34, leading: 0, trailing: 0),
                                      slot: Strip(width: 361, height: 56))
            /// A wider window (an iPad window resized): another strip width, and another adaptive height for it.
            static let wide = Window(name: "wide", size: CGSize(width: 500, height: 852),
                                     insets: ShellInsets(statusBar: 54, top: 5, bottom: 34, leading: 0, trailing: 0),
                                     slot: Strip(width: 468, height: 60))
            /// The phone in landscape: the viewport is too short for a banner (BA-7).
            static let landscape = Window(name: "landscape", size: CGSize(width: 852, height: 393),
                                          insets: ShellInsets(statusBar: 0, top: 0, bottom: 21, leading: 59, trailing: 59),
                                          slot: nil)

            /// The test window, which holds each of them.
            static let stage = CGSize(width: 852, height: 852)

            /// The adaptive banner's height for a strip width.
            static func bannerHeight(_ width: Int) -> Int { width > 400 ? 60 : 56 }
        }

        @MainActor @Observable final class Stage {
            var window = Window.phone
            var page = false
            /// The page shows a popup of its own, drawn inside it (as S09's O12 is).
            var pagePopup = false
            /// The tab hides its banner (S02's editing).
            var editing = false
        }

        /// What the shell reported to the banner and what the banner requested, each with the window and the page of
        /// that moment.
        enum Event: CustomStringConvertible {
            case report(slot: Strip?, reserved: Strip?, covered: Bool, window: Window, page: Bool)
            case request(width: Int, window: Window, page: Bool)

            var description: String {
                func text(_ strip: Strip?) -> String { strip.map { "\($0.width)x\($0.height)" } ?? "none" }
                switch self {
                case .report(let slot, let reserved, let covered, let window, let page):
                    return "report(slot \(text(slot)) reserved \(text(reserved))\(covered ? " covered" : "") in \(window)\(page ? " under the page" : ""))"
                case .request(let width, let window, let page):
                    return "request(\(width) in \(window)\(page ? " under the page" : ""))"
                }
            }
        }

        @MainActor final class Log {
            var events: [Event] = []
            var firstRequest: ContinuousClock.Instant?

            var requests: [Int] {
                events.compactMap { if case .request(let width, _, _) = $0 { width } else { nil } }
            }

            var lastReport: (slot: Strip?, reserved: Strip?, covered: Bool)? {
                for event in events.reversed() {
                    if case .report(let slot, let reserved, let covered, _, _) = event { return (slot, reserved, covered) }
                }
                return nil
            }
        }

        /// The banner as a fixture: it records each request and loads at once, or never answers (a banner still loading).
        @MainActor final class Adapter: BannerAdapter {
            let loads: Bool
            let log: Log
            let stage: Stage

            init(loads: Bool, log: Log, stage: Stage) {
                self.loads = loads
                self.log = log
                self.stage = stage
            }

            func create(width: Int, onLoaded: @escaping @MainActor () -> Void, onFailed: @escaping @MainActor () -> Void) {
                if log.firstRequest == nil { log.firstRequest = .now }
                log.events.append(.request(width: width, window: stage.window, page: stage.page))
                if loads { onLoaded() }
            }

            func destroy() {}
        }

        /// The shell as `RootView` draws it for the banner's window, in the stage's window, over a tab of rows and a page
        /// slot the stage opens; every report to the banner is recorded on its way.
        struct Host: View {
            let monetization: Monetization
            let id: UUID
            let shell: ShellModel
            let stage: Stage
            let reservation: StripReservation
            let log: Log

            var body: some View {
                let window = stage.window
                var banner = monetization.shellBanner(for: id)
                if let place = banner?.place {
                    banner?.place = { [log, stage] slot, reserved, covered in
                        log.events.append(.report(slot: slot, reserved: reserved, covered: covered, window: stage.window,
                                                  page: stage.page))
                        place(slot, reserved, covered)
                    }
                }
                var tab = BannerLayoutTests.rows()
                tab.hidesBanner = stage.editing
                let popup = stage.pagePopup
                return ShellFrame(model: shell, insets: window.insets, content: { _ in tab }, banner: banner,
                                  page: { insets in
                                      guard stage.page else { return nil }
                                      return AnyView(ZStack {
                                          Color.white.accessibilityElement().accessibilityIdentifier("test-page")
                                          if popup {
                                              IonicPopupView(popup: Popup(title: "", lines: ["저장하시겠습니까?"], buttons: [.init(text: "취소")]),
                                                             onTap: { _ in }, insets: insets)
                                          }
                                      })
                                  }, reservation: reservation)
                    .environment(\.locale, Locale(identifier: "ko_KR"))
                    .frame(width: window.size.width, height: window.size.height)
                    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
                    .ignoresSafeArea()
            }
        }

        /// A change, a touch or a pause. `open`, `close` and `pagePopup` are the page's, which the run without a page
        /// skips; the others reach both runs: a window change, a popup the shell shows over everything, S02's editing and
        /// the keyboard of a tab's field.
        enum Step: Sendable {
            case down, up, open, close
            case pagePopup(Bool)
            case window(Window)
            case popup(Bool)
            case editing(Bool)
            case keyboard(Bool)
            case wait(Int)
        }

        /// The tab's layout: its strip reservation, and its scroll view's bottom inset, offset and content height.
        struct Tab: Equatable, CustomStringConvertible {
            var reserved: Strip?
            var inset: Double
            var offset: Double
            var content: Double

            var description: String {
                "reserved \(reserved.map { "\($0.width)x\($0.height)" } ?? "none") inset \(inset) offset \(offset) content \(content)"
            }
        }

        /// What shows above the menu and what the banner did.
        struct Banner: Equatable, CustomStringConvertible {
            var strip: [Double]?
            var shown: Bool
            var wanted: Bool
            var slot: Strip?
            var reported: Strip?
            var covered: Bool
            var requests: [Int]

            var description: String {
                func text(_ strip: Strip?) -> String { strip.map { "\($0.width)x\($0.height)" } ?? "none" }
                return "strip \(strip.map { "\($0)" } ?? "none") shown \(shown) wanted \(wanted) slot \(text(slot)) reported \(text(reported)) covered \(covered) requests \(requests)"
            }
        }

        /// One shell with its own ads, reservation and window.
        @MainActor final class Run {
            let stage = Stage()
            let reservation = StripReservation()
            let log = Log()
            let monetization: Monetization
            let shell = ShellFixture.shell()
            let hosted: HostedView
            let folder: URL
            let loads: Bool
            /// This run opens the page; the other makes the same changes and touches without it.
            let pages: Bool
            /// The popup the shell shows now (`Step.popup`).
            private var popup: UUID?
            /// The tab's scroll view, found before any page covers it.
            private var tabScroll: UIScrollView?

            init(loads: Bool, pages: Bool) throws {
                self.loads = loads
                self.pages = pages
                folder = FileManager.default.temporaryDirectory.appendingPathComponent("page-over-tabs-window-\(UUID().uuidString)")
                let adapter = Adapter(loads: loads, log: log, stage: stage)
                let analytics = UsageAnalytics(sdk: PrivacyRowsTests.Sdk(), records: PrivacyRowsTests.Records(),
                                               trafficType: "development", region: "KR")
                monetization = Monetization(analytics: analytics, settings: BannerSwitchSmokeTests.settings, openURL: { _ in },
                                            appOpenDirectory: folder, platform: { AppOpenWiringTests.ReadyPlatform() },
                                            bannerAdapter: { adapter })
                monetization.bannerHeight = { Window.bannerHeight($0) }
                monetization.configSource = {
                    BannerSwitchSmokeTests.FixedConfig(["tw_banner_enabled": "true", "tw_banner_delay_seconds": "0",
                                                        "tw_app_banner_enabled": "true"])
                }
                monetization.attach(shell)
                let id = UUID()
                hosted = try HostedView(Host(monetization: monetization, id: id, shell: shell, stage: stage,
                                             reservation: reservation, log: log), size: Window.stage)
                monetization.bannerWindowAppeared(id)
                monetization.uiStarted()
            }

            func close() {
                hosted.close()
                try? FileManager.default.removeItem(at: folder)
            }

            func layout() {
                hosted.host.view.setNeedsLayout()
                hosted.host.view.layoutIfNeeded()
            }

            /// The first request is out, its strip is on screen and, when the fixture loads, the banner shows in it.
            var started: Bool {
                log.requests == [361] && hosted.element("shell-banner-strip") != nil && monetization.bannerShown == loads
            }

            func apply(_ step: Step) {
                switch step {
                case .down: reservation.touchDown()
                case .up: reservation.touchUp()
                case .open: if pages { stage.page = true }
                case .close: if pages { stage.page = false }
                case .pagePopup(let shows): if pages { stage.pagePopup = shows }
                case .window(let window): stage.window = window
                case .popup(true):
                    let popup = Popup(title: "날씨", lines: ["오늘 비 소식이 있습니다"], buttons: [.init(text: "확인", style: .dark)])
                    self.popup = popup.id
                    shell.show(popup)
                case .popup(false):
                    if let popup { shell.dismiss(popup) }
                    popup = nil
                case .editing(let on): stage.editing = on
                case .keyboard(let up):
                    // The keyboard of a tab's field over the window's bottom, as the shell's probe hears of it.
                    let bounds = hosted.window.bounds
                    let frame = CGRect(x: 0, y: bounds.maxY - 336, width: bounds.width, height: 336)
                    BannerLayoutTests.probe(in: hosted.window)?
                        .keyboardMoved(to: up ? hosted.window.convert(frame, to: hosted.window.screen.coordinateSpace) : nil, source: .none)
                case .wait: break
                }
            }

            /// The tab's own vertical scroll view: the one with the longest content (the side menu's list scrolls too).
            func scroll() throws -> UIScrollView {
                if let tabScroll { return tabScroll }
                let scrolls = hosted.elements().compactMap { $0 as? UIScrollView }.filter { $0.bounds.height > 300 }
                let found = try #require(scrolls.max { $0.contentSize.height < $1.contentSize.height }, "the tab's page scrolls")
                tabScroll = found
                return found
            }

            static func tenth(_ value: CGFloat) -> Double { (Double(value) * 10).rounded() / 10 }

            func tab() throws -> Tab {
                let scroll = try scroll()
                return Tab(reserved: reservation.reserved, inset: Self.tenth(scroll.adjustedContentInset.bottom),
                           offset: Self.tenth(scroll.contentOffset.y), content: Self.tenth(scroll.contentSize.height))
            }

            func banner() -> Banner {
                let strip = hosted.element("shell-banner-strip")?.accessibilityFrame
                let report = log.lastReport
                return Banner(strip: strip.map { [$0.minX, $0.minY, $0.width, $0.height].map(Self.tenth) },
                              shown: monetization.bannerShown, wanted: monetization.bannerWanted, slot: report?.slot, reported: report?.reserved,
                              covered: report?.covered ?? false, requests: log.requests)
            }
        }

        /// The changes of one case, after the tab was scrolled to its end in the phone's window with its strip reserved.
        struct Path: Sendable, CustomTestStringConvertible {
            let name: String
            let steps: [Step]
            /// The window at the end, and the widths requested by then.
            let last: Window
            let requests: [Int]

            var testDescription: String { name }

            /// The tap that opens the page, and more than the quiet period on it.
            static let open: [Step] = [.down, .open, .up, .wait(700)]
            /// The page's back button.
            static let close: [Step] = [.down, .close, .up]

            static let all = [
                Path(name: "the same window", steps: open + close, last: .phone, requests: [361]),
                Path(name: "resized under the page", steps: open + [.window(.wide), .wait(700)] + close,
                     last: .wide, requests: [361, 468]),
                Path(name: "resized in the update that closes the page", steps: open + [.down, .close, .window(.wide), .up],
                     last: .wide, requests: [361, 468]),
                Path(name: "resized just after the close", steps: open + close + [.wait(30), .window(.wide)],
                     last: .wide, requests: [361, 468]),
                Path(name: "a window with no slot under the page, and back",
                     steps: open + [.window(.landscape), .wait(700), .window(.phone), .wait(700)] + close,
                     last: .phone, requests: [361]),
                Path(name: "a window with no slot under the page, closed there",
                     steps: open + [.window(.landscape), .wait(700)] + close, last: .landscape, requests: [361]),
                // The shell's and the tab's own hiding inputs stay in the tab's plan under a page; what is inside the page
                // is none of them.
                Path(name: "a popup of the shell up before the page opens and still up after it closes",
                     steps: [.down, .popup(true), .up, .wait(700)] + open + close + [.wait(700), .down, .popup(false), .up],
                     last: .phone, requests: [361]),
                Path(name: "a popup of the shell shown over the page",
                     steps: open + [.popup(true), .wait(700), .down, .popup(false), .up, .wait(700)] + close,
                     last: .phone, requests: [361]),
                Path(name: "a popup inside the page",
                     steps: open + [.down, .pagePopup(true), .up, .wait(700), .down, .pagePopup(false), .up, .wait(100)] + close,
                     last: .phone, requests: [361]),
                Path(name: "S02's editing with a page a link opens over it",
                     steps: [.down, .editing(true), .up, .wait(700), .open, .wait(700)] + close
                         + [.wait(700), .down, .editing(false), .up],
                     last: .phone, requests: [361]),
                Path(name: "the keyboard of a tab's field with a page a link opens over it",
                     steps: [.down, .keyboard(true), .up, .wait(700), .open, .wait(700)] + close
                         + [.wait(700), .keyboard(false)],
                     last: .phone, requests: [361]),
            ]
        }

        @Test("BA-5, BA-6, BA-7 (#3383): through a window change or a hiding input of the shell or the tab while a page over the tabs shows, in the update that closes it or just after, the tab's reservation, inset, offset, strip and banner requests are what they are without the page; nothing of the banner is drawn or requested while the page shows",
              arguments: Path.all, [true, false])
        func BA_5_aPageOverTheTabsDoesNotChangeTheTabsStrip(_ path: Path, _ loads: Bool) async throws {
            let plain = try Run(loads: loads, pages: false)
            defer { plain.close() }
            let paged = try Run(loads: loads, pages: true)
            defer { paged.close() }
            let runs = [plain, paged]
            /// One pause for both, then both laid out before either is read.
            func pause(_ ms: Int) async throws {
                try await Task.sleep(for: .milliseconds(ms))
                runs.forEach { $0.layout() }
            }
            for _ in 0..<100 where !runs.allSatisfy(\.started) { try await pause(50) }
            let (started, atTheStart) = (runs.allSatisfy(\.started), runs.map { $0.banner() })
            try #require(started, "the strip is reserved and requested at the phone's width: \(atTheStart)")
            for run in runs {
                let scroll = try run.scroll()
                scroll.setContentOffset(CGPoint(x: 0, y: BannerLayoutTests.extent(scroll) - scroll.bounds.height), animated: false)
            }
            try await pause(StripReservation.quietMs + 300)
            let (before, beforeWithThePage) = (try plain.tab(), try paged.tab())
            try #require(before.reserved == Window.phone.slot && before.offset > 100 && beforeWithThePage == before,
                         "both tabs are read to their end above the strip: \(before), \(beforeWithThePage)")
            let start = runs.map { $0.log.events.count }

            for (index, step) in path.steps.enumerated() {
                guard case .wait(let ms) = step else {
                    runs.forEach { $0.apply(step) }
                    continue
                }
                try await pause(ms)
                let (without, with) = (try plain.tab(), try paged.tab())
                #expect(with == without, "\(path.name), step \(index): the tab with the page \(with), without it \(without)")
                if paged.stage.page {
                    let banner = paged.banner()
                    #expect(paged.hosted.element("test-page") != nil)
                    #expect(banner.strip == nil && !banner.shown && banner.covered,
                            "\(path.name), step \(index): no strip, no banner and a covered report under the page: \(banner)")
                }
            }
            // Just after the return, before the quiet period of the last touch has passed.
            try await pause(60)
            let (without, with) = (try plain.tab(), try paged.tab())
            #expect(with == without, "\(path.name), just after the return: the tab with the page \(with), without it \(without)")
            #expect(paged.banner().strip == plain.banner().strip,
                    "\(path.name), just after the return: the strip on screen \(paged.banner()), without the page \(plain.banner())")
            // The stable transition, and the 5 s spacing of a second request.
            let first = try #require(runs.compactMap(\.log.firstRequest).max())
            let spaced = first + .milliseconds(Int(TwAds.spacingMs) + 300)
            while ContinuousClock.now < spaced { try await pause(100) }
            try await pause(StripReservation.quietMs + 400)
            let (tab, tabWithout) = (try paged.tab(), try plain.tab())
            let (banner, bannerWithout) = (paged.banner(), plain.banner())
            #expect(tab == tabWithout, "\(path.name), at the end: the tab with the page \(tab), without it \(tabWithout)")
            #expect(banner == bannerWithout, "\(path.name), at the end: with the page \(banner), without it \(bannerWithout)")
            // What each must have reached by itself: two shells that both missed a request, or did nothing, agree too.
            #expect(banner.requests == path.requests, "\(path.name), with the page: the requests, the last one at the last window's width: \(banner)")
            #expect(bannerWithout.requests == path.requests, "\(path.name), without the page: the requests: \(bannerWithout)")
            #expect(tab.reserved == path.last.slot && tabWithout.reserved == path.last.slot,
                    "\(path.name): the last window's strip is reserved: \(tab), without the page \(tabWithout)")
            for (name, state) in [("with", banner), ("without", bannerWithout)] {
                #expect(state.shown == (loads && path.last.slot != nil) && (state.strip != nil) == (path.last.slot != nil)
                            && state.slot == path.last.slot && state.reported == path.last.slot && !state.covered,
                        "\(path.name), \(name) the page: the strip on screen and the banner in it when it loaded: \(state)")
            }

            // Every report pairs the current window's slot with the reservation, and a request follows only a report of
            // that slot reserved and uncovered, at its width, with no page showing.
            for (run, start) in zip(runs, start) {
                let name = "\(path.name), \(run.pages ? "with" : "without") the page"
                var last: (slot: Strip?, reserved: Strip?, covered: Bool)?
                for (index, event) in run.log.events.enumerated() {
                    switch event {
                    case .report(let slot, let reserved, let covered, let window, let page):
                        last = (slot, reserved, covered)
                        // Before the tab was ready the menu was not measured yet, and no slot was known.
                        guard index >= start else { continue }
                        #expect(slot == window.slot, "\(name): the reported slot is the window's: \(event)")
                        #expect(!page || covered, "\(name): covered under the page: \(event)")
                    case .request(let width, let window, let page):
                        guard index >= start else { continue }
                        #expect(!page, "\(name): no request while the page shows: \(event)")
                        #expect(width == window.slot?.width, "\(name): a request at the window's slot: \(event)")
                        let reported = last.map { $0.reserved != nil && $0.reserved == $0.slot && !$0.covered && $0.slot?.width == width }
                        #expect(reported == true, "\(name): a request follows a report of its strip, reserved and uncovered: \(event)")
                    }
                }
            }
        }
    }
}
