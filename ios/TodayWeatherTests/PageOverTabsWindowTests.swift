import Foundation
import SwiftUI
import Testing
import TWDomain
import UIKit
@testable import TodayWeather

/// A page over the tabs does not change the tab's strip underneath (#3383, specs/issue-3246.md BA-5 to BA-7; AK,
/// 2026-12-08): while it shows, the tab's reservation follows the tab's own plan, as it would without the page. The
/// oracle is the shell without the page. Shells run side by side on one virtual clock, each with the app's
/// `Monetization` over fixtures of UMP, the Ads SDK, Remote Config, the banner and App Open (no network): all get the
/// same inputs at the same moments (a window change, the text size, a popup the shell shows over everything, the side
/// menu, another tab, S02's editing, the keyboard of a tab's field, the privacy form, the banner's Remote Config
/// switch, an App Open ad, the spacing deadline) and the same touches; half of them also open and close a page over
/// the tabs, alone or in the same update as one of those inputs. At every pause the tab's reservation, bottom inset and
/// scroll offset are the same with the page and without it, and after the return so are the strip on screen, the
/// banner and its requests. Where the page's close is a request moment the shell without the page cannot have (a page
/// open from launch), and for every report and request of every shell, the absolute rules hold: nothing of the banner
/// is drawn or requested while the page shows, no report pairs a strip with a slot the current window and text size do
/// not give (BA-7), and no request starts while something covers or holds the banner. Each shell is laid out in a frame
/// of the window's size inside a larger test window, so a window change reaches the shell's size and insets in one
/// update, as a rotation does through `ShellView`.
extension HostedShellTests {
    @MainActor struct PageOverTabsWindowTests {
        /// The text size of the rows that change it: the menu's labels grow and so does the menu (BA-8). In Korean at
        /// the phone's width the short labels still fit there on one line; from accessibility2 on they do not, and the
        /// glyph-only menu (#3395) is no taller than at the regular size.
        static let largeText = DynamicTypeSize.accessibility1

        /// A window the shell is laid out in, and the strip it can host (nil: none, BA-7) with `bannerHeight`, at the
        /// regular text size and at `largeText`.
        struct Window: Equatable, Sendable, CustomStringConvertible {
            let name: String
            let size: CGSize
            let insets: ShellInsets
            let slot: Strip?
            let largeTextSlot: Strip?

            var description: String { name }

            func slot(_ type: DynamicTypeSize) -> Strip? { type.isAccessibilitySize ? largeTextSlot : slot }

            static let phoneInsets = ShellInsets(statusBar: 54, top: 5, bottom: 34, leading: 0, trailing: 0)
            static let phone = Window(name: "phone", size: CGSize(width: 393, height: 852), insets: phoneInsets,
                                      slot: Strip(width: 361, height: 56), largeTextSlot: Strip(width: 361, height: 56))
            /// A wider window (an iPad window resized): another strip width, and another adaptive height for it.
            static let wide = Window(name: "wide", size: CGSize(width: 500, height: 852), insets: phoneInsets,
                                     slot: Strip(width: 468, height: 60), largeTextSlot: Strip(width: 468, height: 60))
            /// The phone in landscape: the viewport is too short for a banner (BA-7).
            static let landscape = Window(name: "landscape", size: CGSize(width: 852, height: 393),
                                          insets: ShellInsets(statusBar: 0, top: 0, bottom: 21, leading: 59, trailing: 59),
                                          slot: nil, largeTextSlot: nil)
            /// The menu block at the regular text size: the 48 pt tabs in the surface's 4 pt inset and the block's 4 pt
            /// top padding (each case checks BA-7 against the menu on screen at its end).
            static let regularMenu = 60.0
            /// A short phone window, one point more than BA-7 needs for the strip at the regular text size: the larger
            /// menu of `largeText` leaves no slot.
            static let short = Window(
                name: "short",
                size: CGSize(width: 393, height: (Double(phoneInsets.statusBar + phoneInsets.top) + regularMenu
                    + BottomArea.stripHeight(banner: 56) + BottomArea.menuBottomOffset(bottomInset: Double(phoneInsets.bottom))
                    + BottomArea.minViewport + 1).rounded(.up)),
                insets: phoneInsets, slot: Strip(width: 361, height: 56), largeTextSlot: nil)

            /// The test window, which holds each of them.
            static let stage = CGSize(width: 852, height: 852)

            /// The adaptive banner's height for a strip width.
            static func bannerHeight(_ width: Int) -> Int { width > 400 ? 60 : 56 }

            /// The window as `BottomArea` reads it.
            var area: WindowSize {
                WindowSize(width: size.width, height: size.height, topInset: insets.statusBar + insets.top,
                           bottomInset: insets.bottom, sideInsets: insets.leading + insets.trailing)
            }
        }

        @MainActor @Observable final class Stage {
            var window = Window.phone
            var type = DynamicTypeSize.large
            var page = false
            /// The page shows a popup of its own, drawn inside it (as S09's O12 is).
            var pagePopup = false
            /// The tab hides its banner (S02's editing).
            var editing = false
        }

        /// The inputs at one moment: the window, the text size, the page, what covers the banner in the shell's layout
        /// besides the page, and what holds it outside the layout.
        struct Moment: CustomStringConvertible {
            var window: Window
            var type: DynamicTypeSize
            var page: Bool
            var covers: [String]
            var holds: [String]

            /// The strip the window can host at this text size (BA-7).
            var slot: Strip? { window.slot(type) }

            var description: String {
                let text = type.isAccessibilitySize ? " at the large text" : ""
                let over = (page ? ["the page"] : []) + covers + holds
                return "\(window)\(text)\(over.isEmpty ? "" : " under \(over.joined(separator: ", "))")"
            }
        }

        /// What the shell reported to the banner and what the banner requested, each with the inputs of that moment.
        enum Event: CustomStringConvertible {
            case report(slot: Strip?, reserved: Strip?, covered: Bool, at: Moment)
            case request(width: Int, at: Moment)

            var description: String {
                func text(_ strip: Strip?) -> String { strip.map { "\($0.width)x\($0.height)" } ?? "none" }
                switch self {
                case .report(let slot, let reserved, let covered, let at):
                    return "report(slot \(text(slot)) reserved \(text(reserved))\(covered ? " covered" : "") in \(at))"
                case .request(let width, let at):
                    return "request(\(width) in \(at))"
                }
            }
        }

        @MainActor final class Log {
            var events: [Event] = []

            var requests: [Int] {
                events.compactMap { if case .request(let width, _) = $0 { width } else { nil } }
            }

            var lastReport: (slot: Strip?, reserved: Strip?, covered: Bool)? {
                for event in events.reversed() {
                    if case .report(let slot, let reserved, let covered, _) = event { return (slot, reserved, covered) }
                }
                return nil
            }
        }

        /// A clock that moves only when the test advances it; due timers run in time order (as the Core tests'
        /// `VirtualClock`). The shells of one case share it, so the banner's spacing and App Open's settle period pass
        /// for all of them at the same moment and no test waits for them.
        @MainActor final class Clock: AdsClock {
            private(set) var nowMs: Int64 = 0
            private var timers: [(due: Int64, order: Int, timer: Timer, action: @MainActor () -> Void)] = []
            private var order = 0

            final class Timer: AdsTimer {
                var cancelled = false
                func cancel() { cancelled = true }
            }

            func after(_ ms: Int64, _ action: @escaping @MainActor () -> Void) -> AdsTimer {
                let timer = Timer()
                order += 1
                timers.append((nowMs + max(0, ms), order, timer, action))
                return timer
            }

            /// Moves the clock by `ms`, running every timer that falls due on the way.
            func advance(_ ms: Int64) {
                let end = nowMs + ms
                while let next = timers.filter({ !$0.timer.cancelled && $0.due <= end }).min(by: { ($0.due, $0.order) < ($1.due, $1.order) }) {
                    timers.removeAll { $0.timer === next.timer }
                    nowMs = next.due
                    next.action()
                }
                timers.removeAll { $0.timer.cancelled }
                nowMs = end
            }
        }

        /// The banner as a fixture: it records each request and loads at once, or never answers (a banner still loading);
        /// a request at one of the `noFill` widths fails at once, inside the call (no fill).
        @MainActor final class Adapter: BannerAdapter {
            let loads: Bool
            let noFill: Set<Int>
            let log: Log
            var moment: @MainActor () -> Moment? = { nil }
            private var pending: (load: @MainActor () -> Void, fail: @MainActor (BannerLoadFailure) -> Void)?

            init(loads: Bool, noFill: Set<Int> = [], log: Log) {
                self.loads = loads
                self.noFill = noFill
                self.log = log
            }

            func create(width: Int, onLoaded: @escaping @MainActor () -> Void,
                        onFailed: @escaping @MainActor (BannerLoadFailure) -> Void) {
                if let at = moment() { log.events.append(.request(width: width, at: at)) }
                if noFill.contains(width) { return onFailed(.noFill) }
                if loads { onLoaded() } else { pending = (onLoaded, onFailed) }
            }

            func destroy() { pending = nil }

            func fail(_ failure: BannerLoadFailure) {
                let callback = pending?.fail
                pending = nil
                callback?(failure)
            }

            func load() {
                let callback = pending?.load
                pending = nil
                callback?()
            }
        }

        /// UMP answered "not required" and the Ads SDK started, as `AppOpenWiringTests.ReadyPlatform`; the privacy
        /// options form stays open until the test closes it.
        @MainActor final class Platform: AdsPlatform {
            private var formDone: (@MainActor (String?) -> Void)?

            var formOpen: Bool { formDone != nil }
            var canRequestAds: Bool { true }
            var consentStatus: AdsConsentStatus { .notRequired }
            var privacyOptionsRequired: Bool { true }
            func requestConsentUpdate(_ done: @escaping @MainActor (String?) -> Void) { done(nil) }
            func loadConsentForm(_ done: @escaping @MainActor ((any AdsConsentForm)?, String?) -> Void) { done(nil, "unused") }
            func startSdk(_ ready: @escaping @MainActor () -> Void) { ready() }
            func presentPrivacyOptions(_ done: @escaping @MainActor (String?) -> Void) { formDone = done }
            func privacyState() -> (TrackingStatus, AdConsentRecord) {
                (.denied, AdConsentRecord(gdprApplies: 0, purposeConsents: nil))
            }

            /// The user closes the form.
            func closeForm() {
                let done = formDone
                formDone = nil
                done?(nil)
            }
        }

        /// Remote Config answering at once, with App Open on at 100 %; the test publishes the banner's own switch to
        /// the open app (the Realtime update of a format key).
        final class Config: BannerConfigSource {
            private(set) var banner: Bool
            private var notify: (@MainActor (Set<String>) -> Void)?

            init(banner: Bool) { self.banner = banner }

            func setDefaults(_ defaults: [String: String], done: @escaping @MainActor (Bool) -> Void) { done(true) }
            func setSettings(fetchTimeoutSeconds: Double, minimumFetchIntervalSeconds: Double,
                             done: @escaping @MainActor (Bool) -> Void) { done(true) }
            func loadActivated(done: @escaping @MainActor (Bool) -> Void) { done(true) }
            func fetchAndActivate(done: @escaping @MainActor (Bool) -> Void) { done(true) }
            func observeFormatUpdates(_ notify: @escaping @MainActor (Set<String>) -> Void) { self.notify = notify }
            func activateUpdate(done: @escaping @MainActor (Bool) -> Void) { done(true) }
            func values() -> [String: String] {
                ["tw_banner_enabled": "true", "tw_banner_delay_seconds": "0", "tw_app_banner_enabled": banner ? "true" : "false",
                 "tw_app_open_enabled": "true", "tw_app_open_chance": "100", "tw_app_open_daily_cap": "5"]
            }

            func publish(banner: Bool) {
                self.banner = banner
                notify?([RemoteBannerConfig.appBannerEnabledKey])
            }
        }

        /// A loaded App Open ad.
        @MainActor final class Ad: AppOpenCreative {}

        /// The scene's presenter for App Open: the ad covers the scene from the present call until the test closes it;
        /// no view controller is presented.
        @MainActor final class Presenter: AppOpenPresenter {
            let token = "page-over-tabs-window-\(UUID().uuidString)"
            private var events: (any AppOpenEvents)?
            private var reported = false
            /// An ad covers the scene.
            private(set) var showing = false

            func present(_ ad: any AppOpenCreative, events: any AppOpenEvents) throws {
                self.events = events
                reported = false
                showing = true
            }

            func presenting() {}
            func ended(failed: Bool) {}

            /// The SDK reports the ad on screen and its impression.
            func shown() {
                guard let events, !reported else { return }
                reported = true
                events.showed()
                events.impression()
            }

            /// The ad's close button, then the SDK's close report.
            func close() {
                guard let events else { return }
                self.events = nil
                showing = false
                events.dismissed()
            }
        }

        /// The shell as `RootView` draws it for the banner's window, in the stage's window and text size, over a tab
        /// of rows and a page slot the stage opens; every report to the banner is recorded on its way.
        struct Host: View {
            let monetization: Monetization
            let id: UUID
            let scene: String
            let shell: ShellModel
            let stage: Stage
            let reservation: StripReservation
            let log: Log
            let moment: @MainActor () -> Moment

            var body: some View {
                let window = stage.window
                var banner = monetization.shellBanner(for: id, scene: scene)
                if let place = banner?.place {
                    banner?.place = { [log, moment] slot, reserved, covered in
                        log.events.append(.report(slot: slot, reserved: reserved, covered: covered, at: moment()))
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
                    .environment(\.dynamicTypeSize, stage.type)
                    .frame(width: window.size.width, height: window.size.height)
                    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
                    .ignoresSafeArea()
            }
        }

        /// A change, a touch or a pause. `open`, `close` and `pagePopup` are the page's, which the shells without a
        /// page skip; the others reach every shell. The steps up to the next pause reach the shell in one update.
        enum Step: Sendable {
            case down, up, open, close
            case pagePopup(Bool)
            case window(Window)
            /// The text size: `largeText`, or the regular one.
            case text(Bool)
            /// A popup the shell shows over everything.
            case popup(Bool)
            case menu(Bool)
            /// Another tab is selected without a tap on the menu (a link), or the first one again.
            case otherTab(Bool)
            /// S02's editing: the tab hides its banner.
            case editing(Bool)
            /// The keyboard of a tab's field.
            case keyboard(Bool)
            /// UMP's privacy options form opens from the side menu's row (no request is permitted) or closes.
            case form(Bool)
            /// Remote Config publishes the banner's own switch.
            case config(Bool)
            /// An ordinary return to the app presents an App Open ad, or the ad closes.
            case appOpen(Bool)
            /// The banner's spacing passes on the virtual clock.
            case advance
            /// A pause until every reservation is stable (the quiet period after a touch) and laid out.
            case settle
            /// A pause of so many milliseconds.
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
            let clock: Clock
            let platform: Platform
            let config: Config
            let adapter: Adapter
            let presenter = Presenter()
            let monetization: Monetization
            let shell = ShellFixture.shell()
            private(set) var hosted: HostedView!
            let folder: URL
            let loads: Bool
            /// This shell opens the page; the others make the same changes and touches without it.
            let pages: Bool
            /// The tab the shell starts on.
            let home: ShellTab
            let id = UUID()
            /// The popup the shell shows now (`Step.popup`).
            private var popup: UUID?
            private(set) var keyboardUp = false
            /// The tab's scroll view, found before any page covers it.
            private var tabScroll: UIScrollView?

            init(clock: Clock, loads: Bool, pages: Bool, window: Window = .phone, bannerOn: Bool = true, noFill: Set<Int> = []) {
                self.clock = clock
                self.loads = loads
                self.pages = pages
                home = shell.selected
                stage.window = window
                folder = FileManager.default.temporaryDirectory.appendingPathComponent("page-over-tabs-window-\(UUID().uuidString)")
                let platform = Platform()
                self.platform = platform
                let config = Config(banner: bannerOn)
                self.config = config
                let adapter = Adapter(loads: loads, noFill: noFill, log: log)
                self.adapter = adapter
                let analytics = UsageAnalytics(sdk: PrivacyRowsTests.Sdk(), records: PrivacyRowsTests.Records(),
                                               trafficType: "development", region: "KR")
                monetization = Monetization(analytics: analytics, settings: AppOpenWiringTests.settings, openURL: { _ in },
                                            appOpenDirectory: folder,
                                            appOpenRequest: { wanted, loaded, _ in
                                                guard wanted() else { return }
                                                loaded(Ad())
                                            }, platform: { platform }, bannerAdapter: { adapter }, clock: clock)
                monetization.bannerHeight = { Window.bannerHeight($0) }
                monetization.configSource = { config }
                monetization.readTracking = { .denied }
                monetization.setupDone = { true }
                monetization.weatherSettledNow = { true }
                monetization.attach(shell)
                adapter.moment = { [weak self] in self?.moment() }
            }

            /// The shell's window appears and the ads start, with `first` in place from the launch: before anything is
            /// laid out or requested (a page a link opened, a popup, the side menu, editing, the keyboard, the privacy
            /// form, an App Open ad).
            func start(_ first: [Step] = []) throws {
                for step in first {
                    switch step {
                    case .keyboard, .form, .appOpen: break
                    default: apply(step)
                    }
                }
                hosted = try HostedView(Host(monetization: monetization, id: id, scene: presenter.token, shell: shell, stage: stage,
                                             reservation: reservation, log: log, moment: { [unowned self] in self.moment() }),
                                        size: Window.stage)
                for step in first { if case .keyboard = step { apply(step) } }
                startAds(first)
            }

            /// The ads start as at a launch, with what `first` has in place then. `start` hosts the shell's view first;
            /// `StripDecisionTests` hosts none and gives the strip's decision the bodies' inputs itself.
            func startAds(_ first: [Step] = []) {
                if hosted == nil {
                    for step in first {
                        switch step {
                        case .form, .appOpen: break
                        default: apply(step)
                        }
                    }
                }
                monetization.bannerWindowAppeared(id)
                monetization.uiStarted()
                // The cold launch's entry: the weather has settled, so it takes no ad and one is loaded for a return.
                monetization.sceneActivated(presenter)
                clock.advance(AppOpenService.routeSettleMs)
                for step in first {
                    switch step {
                    case .form: apply(step)
                    case .appOpen:
                        apply(step)
                        entered()
                    default: break
                    }
                }
            }

            func close() {
                hosted?.close()
                try? FileManager.default.removeItem(at: folder)
            }

            func layout() {
                hosted.host.view.setNeedsLayout()
                hosted.host.view.layoutIfNeeded()
            }

            /// The inputs now.
            func moment() -> Moment {
                var covers: [String] = []
                if shell.menuOpen { covers.append("the side menu") }
                if !shell.popups.isEmpty { covers.append("a popup") }
                if stage.editing { covers.append("S02's editing") }
                if keyboardUp { covers.append("the keyboard") }
                var holds: [String] = []
                if platform.formOpen { holds.append("the privacy form") }
                if !config.banner { holds.append("the banner's switch off") }
                if presenter.showing { holds.append("an App Open ad") }
                return Moment(window: stage.window, type: stage.type, page: stage.page, covers: covers, holds: holds)
            }

            /// The launch has settled: without a page, the window's strip is on screen, requested once and, when the
            /// fixture loads, filled; under a page from launch, the tab's strip is reserved and nothing is requested.
            var started: Bool {
                let slot = stage.window.slot(stage.type)
                if stage.page {
                    guard let report = log.lastReport else { return false }
                    return reservation.reserved == slot && report.slot == slot && report.covered && log.requests.isEmpty
                }
                return log.requests == (slot.map { [$0.width] } ?? []) && (hosted.element("shell-banner-strip") != nil) == (slot != nil)
                    && monetization.bannerShown == (loads && slot != nil)
            }

            func apply(_ step: Step) {
                switch step {
                case .down: reservation.touchDown()
                case .up: reservation.touchUp()
                case .open: if pages { stage.page = true }
                case .close: if pages { stage.page = false }
                case .pagePopup(let shows): if pages { stage.pagePopup = shows }
                case .window(let window): stage.window = window
                case .text(let large): stage.type = large ? PageOverTabsWindowTests.largeText : .large
                case .popup(true):
                    let popup = Popup(title: "날씨", lines: ["오늘 비 소식이 있습니다"], buttons: [.init(text: "확인", style: .dark)])
                    self.popup = popup.id
                    shell.show(popup)
                case .popup(false):
                    if let popup { shell.dismiss(popup) }
                    popup = nil
                case .menu(true): shell.openMenu()
                case .menu(false): shell.closeMenu()
                case .otherTab(let other):
                    shell.select(other ? (home == .air ? .forecast : .air) : home)
                    // The tab's page is another view now.
                    tabScroll = nil
                case .editing(let on): stage.editing = on
                case .keyboard(let up):
                    // The keyboard of a tab's field over the window's bottom, as the shell's probe hears of it.
                    keyboardUp = up
                    guard let hosted else { break }
                    let bounds = hosted.window.bounds
                    let frame = CGRect(x: 0, y: bounds.maxY - 336, width: bounds.width, height: 336)
                    BannerLayoutTests.probe(in: hosted.window)?
                        .keyboardMoved(to: up ? hosted.window.convert(frame, to: hosted.window.screen.coordinateSpace) : nil, source: .none)
                case .form(true): shell.onMenuRow(.adPrivacy)
                case .form(false): platform.closeForm()
                case .config(let on): config.publish(banner: on)
                case .appOpen(true):
                    // Every scene went to the background and this one returns: an entry App Open may take.
                    monetization.sceneResigned(presenter)
                    monetization.appOpen.appEnteredBackground()
                    monetization.sceneActivated(presenter)
                case .appOpen(false): presenter.close()
                case .advance, .settle, .wait: break
                }
            }

            /// The banner as the shell's body gets it for this window, every report recorded on its way (as `Host` does).
            func shellBanner() -> ShellBanner? {
                var banner = monetization.shellBanner(for: id, scene: presenter.token)
                if let place = banner?.place {
                    banner?.place = { [log, unowned self] slot, reserved, covered in
                        log.events.append(.report(slot: slot, reserved: reserved, covered: covered, at: self.moment()))
                        place(slot, reserved, covered)
                    }
                }
                return banner
            }

            /// The settle period of a return's entry passes: App Open presents its ad, and the SDK reports it on screen.
            func entered() {
                clock.advance(AppOpenService.routeSettleMs)
                presenter.shown()
            }

            /// The tab's own vertical scroll view: the one with the longest content (the side menu's list scrolls too).
            func scroll() throws -> UIScrollView {
                if let tabScroll, tabScroll.window != nil { return tabScroll }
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

            /// The strip's touch guards in the window (BA-2): one while a strip is drawn, none otherwise.
            func guards() -> Int {
                var count = 0
                var queue: [UIView] = [hosted.window]
                while let view = queue.popLast() {
                    if view is BannerStripGuard.GuardView { count += 1 }
                    queue += view.subviews
                }
                return count
            }

            /// The menu block on screen (BA-7's measured menu): the surface around the tabs with the block's top padding.
            func menuBlock() throws -> Double {
                Double(try BannerLayoutTests.menuSurface(hosted).height) + BottomArea.menuTopPadding
            }

            /// The absolute rules of this shell's reports and requests, from its launch on. A report is covered under a
            /// page and under what the shell's layout hides the banner for; one that pairs a reserved strip with its
            /// slot, uncovered, carries the slot of the window and text size of its moment. A request starts with
            /// nothing over the banner and nothing holding it, at the width of that moment's slot, after a report that
            /// paired its strip, reserved and uncovered.
            func checkLog(_ name: String) {
                var last: (slot: Strip?, reserved: Strip?, covered: Bool)?
                for event in log.events {
                    switch event {
                    case .report(let slot, let reserved, let covered, let at):
                        last = (slot, reserved, covered)
                        #expect(covered || (!at.page && at.covers.isEmpty), "\(name): covered under what hides the banner: \(event)")
                        // A report that pairs a strip with its slot, uncovered, lets the banner request and show.
                        if reserved != nil, reserved == slot, !covered {
                            #expect(slot == at.slot,
                                    "\(name): a strip is paired with the slot the window gives at its text size (BA-7): \(event)")
                        }
                    case .request(let width, let at):
                        #expect(!at.page, "\(name): no request while the page shows: \(event)")
                        #expect(at.covers.isEmpty && at.holds.isEmpty, "\(name): no request under a cover or a hold: \(event)")
                        #expect(width == at.slot?.width, "\(name): a request at the slot the window gives at its text size (BA-7): \(event)")
                        let paired = last.map { $0.reserved != nil && $0.reserved == $0.slot && !$0.covered && $0.slot?.width == width } ?? false
                        #expect(paired, "\(name): a request follows a report of its strip, reserved and uncovered: \(event)")
                    }
                }
            }
        }

        @Test func networkFailureReleasesAndRereservesTheSameWidth() async throws {
            let clock = Clock()
            let run = Run(clock: clock, loads: false, pages: true)
            defer { run.close() }
            let strip = try #require(Window.phone.slot)

            func layoutUntil(_ condition: () -> Bool) async throws {
                for _ in 0..<100 {
                    try await Task.sleep(for: .milliseconds(25))
                    run.layout()
                    if condition() { return }
                }
            }

            try run.start()
            try await layoutUntil { run.started }
            try #require(run.started && run.banner().reported == strip)
            run.adapter.fail(.network)
            try await layoutUntil { run.reservation.reserved == nil && run.banner().strip == nil }
            try #require(run.reservation.reserved == nil && run.banner().strip == nil && !run.banner().wanted)

            run.apply(.open)
            try await layoutUntil { run.banner().covered }
            try #require(run.banner().covered)
            clock.advance(120_000)
            #expect(run.banner().requests == [strip.width] && !run.banner().wanted)

            run.apply(.down)
            run.apply(.close)
            try await layoutUntil { !run.banner().covered && run.banner().wanted }
            try #require(run.banner().wanted, "the returning layout reopens the width")
            #expect(run.banner().reported == nil && run.reservation.reserved == nil)
            #expect(run.banner().requests == [strip.width], "the shell has yet to reserve the strip")

            run.apply(.up)
            try await layoutUntil { run.banner().requests.count == 2 && run.banner().strip != nil }
            #expect(run.reservation.reserved == strip && run.banner().reported == strip && run.banner().strip != nil)
            #expect(run.banner().requests == [strip.width, strip.width])
            run.adapter.load()
            try await layoutUntil { run.banner().shown }
            #expect(run.banner().shown)
            run.checkLog("#3529 first-load recovery")
        }

        /// The shells of one case on one clock: with a banner that loads and with one still loading, each without the
        /// page and with it.
        @MainActor final class Cast {
            let clock = Clock()
            let runs: [Run]

            init(window: Window) {
                var runs: [Run] = []
                for loads in [true, false] {
                    for pages in [false, true] { runs.append(Run(clock: clock, loads: loads, pages: pages, window: window)) }
                }
                self.runs = runs
            }

            /// The shell without the page and the one with it, for each banner.
            var pairs: [(plain: Run, paged: Run)] { [(runs[0], runs[1]), (runs[2], runs[3])] }

            /// `launchPage`: the shells with a page start under it, opened by a link at launch.
            func start(launchPage: Bool) throws {
                for run in runs { try run.start(launchPage && run.pages ? [.open] : []) }
            }

            func close() { runs.forEach { $0.close() } }

            /// One pause for all, then all laid out before any is read.
            func pause(_ ms: Int) async throws {
                try await Task.sleep(for: .milliseconds(ms))
                runs.forEach { $0.layout() }
            }

            /// Until no reservation waits for its quiet period, and what follows a stable transition is laid out.
            func settle() async throws {
                try await pause(60)
                for _ in 0..<80 where !runs.allSatisfy({ !$0.reservation.quietPending && ($0.reservation.stable || $0.presenter.showing) }) {
                    try await pause(25)
                }
                try await pause(70)
                try await pause(70)
            }

            func apply(_ step: Step) async throws {
                switch step {
                case .settle: try await settle()
                case .wait(let ms): try await pause(ms)
                case .advance: clock.advance(TwAds.spacingMs)
                default:
                    runs.forEach { $0.apply(step) }
                    if case .appOpen(true) = step { runs.forEach { $0.entered() } }
                }
            }
        }

        /// The changes of one case, after the tab was scrolled to its end with its strip reserved.
        struct Row: Sendable, CustomTestStringConvertible {
            let name: String
            /// The shells with a page start under it, opened by a link at launch: they have requested nothing, and the
            /// page's close is the first moment they can.
            var launchPage = false
            /// The window at the start.
            var window = Window.phone
            let steps: [Step]
            /// The widths requested by the end without the page; nil: as many and as wide as with it, whatever they are.
            var requests: [Int]? = nil
            /// The widths requested by the end with the page where they differ from those without it (`launchPage`).
            var paged: [Int]? = nil

            var testDescription: String { name }

            /// The tap that opens the page, with `with` in the same update, and more than the quiet period on it.
            static func open(_ with: Step...) -> [Step] { [.down, .open] + with + [.up, .settle] }
            /// The page's back button, with `with` in the same update; the case's end, or a pause, follows.
            static func back(_ with: Step...) -> [Step] { [.down, .close] + with + [.up] }
            /// A tap on the tab that changes something.
            static func tap(_ steps: Step...) -> [Step] { [.down] + steps + [.up, .settle] }
            /// Changes without a touch (a link, the system), in one update.
            static func link(_ steps: Step...) -> [Step] { steps + [.settle] }

            /// A window change or a hiding input of the shell or the tab while the page shows, in the update that
            /// closes it or just after.
            static let paths = [
                Row(name: "the same window", steps: open() + back(), requests: [361]),
                // The spacing passes while the page shows: the shell without the page requests at the new width then,
                // the one with it only once the page has closed.
                Row(name: "resized under the page, the spacing passing there",
                    steps: open() + [.window(.wide), .settle, .advance, .settle] + back(), requests: [361, 468]),
                Row(name: "resized in the update that closes the page", steps: open() + back(.window(.wide)), requests: [361, 468]),
                Row(name: "resized just after the close", steps: open() + back() + [.wait(30), .window(.wide)], requests: [361, 468]),
                Row(name: "a window with no slot under the page, and back",
                    steps: open() + [.window(.landscape), .settle, .window(.phone), .settle] + back(), requests: [361]),
                Row(name: "a window with no slot under the page, closed there",
                    steps: open() + [.window(.landscape), .settle] + back(), requests: [361]),
                Row(name: "the spacing passes in the update that closes the page",
                    steps: open() + [.window(.wide), .settle] + back(.advance), requests: [361, 468]),
                // The shell's and the tab's own hiding inputs stay in the tab's plan under a page; what is inside the page
                // is none of them.
                Row(name: "a popup of the shell up before the page opens and still up after it closes",
                    steps: tap(.popup(true)) + open() + back() + [.settle] + tap(.popup(false)), requests: [361]),
                Row(name: "a popup of the shell shown over the page",
                    steps: open() + [.popup(true), .settle] + tap(.popup(false)) + back(), requests: [361]),
                Row(name: "a popup inside the page",
                    steps: open() + tap(.pagePopup(true)) + tap(.pagePopup(false)) + back(), requests: [361]),
                Row(name: "S02's editing with a page a link opens over it",
                    steps: tap(.editing(true)) + link(.open) + back() + [.settle] + tap(.editing(false)), requests: [361]),
                Row(name: "the keyboard of a tab's field with a page a link opens over it",
                    steps: tap(.keyboard(true)) + link(.open) + back() + [.settle] + link(.keyboard(false)), requests: [361]),
            ]

            /// An input the shell reacts to, and its undoing; in a window where it matters.
            struct Input: Sendable {
                let name: String
                let on: Step
                let off: Step
                var window = Window.phone
                /// The requests of the rows that start under a page from launch: of the shell without the page, of the
                /// one whose page closes with the input, and of the one whose page closes with its undoing.
                var launch: (plain: [Int], closedWith: [Int], undoneWith: [Int]) = ([361], [361], [361])
            }

            static let inputs = [
                Input(name: "larger text", on: .text(true), off: .text(false), window: .short),
                // Closed into the wider window, the page's shell first requests at that width, and at the phone's after
                // the spacing.
                Input(name: "a wider window", on: .window(.wide), off: .window(.phone), launch: ([361], [468, 361], [361])),
                Input(name: "a rotation to landscape", on: .window(.landscape), off: .window(.phone)),
                Input(name: "a popup of the shell", on: .popup(true), off: .popup(false)),
                Input(name: "the side menu", on: .menu(true), off: .menu(false)),
                Input(name: "another tab by a link", on: .otherTab(true), off: .otherTab(false)),
                Input(name: "S02's editing", on: .editing(true), off: .editing(false)),
                Input(name: "the keyboard", on: .keyboard(true), off: .keyboard(false)),
                // Withdrawn, the loaded banner is destroyed: allowed again, the shell without the page requests anew
                // after the spacing; the page's shell had requested nothing before.
                Input(name: "the privacy form (consent)", on: .form(true), off: .form(false), launch: ([361, 361], [361], [361])),
                Input(name: "the banner's Remote Config switch off", on: .config(false), off: .config(true),
                      launch: ([361, 361], [361], [361])),
                Input(name: "an App Open ad", on: .appOpen(true), off: .appOpen(false)),
            ]

            /// Each input in the update in which the page opens and in the one in which it closes, both ways.
            static let events: [Row] = inputs.flatMap { input in
                [
                    Row(name: "\(input.name) with the tap that opens the page, undone with its back button",
                        window: input.window, steps: open(input.on) + back(input.off)),
                    Row(name: "\(input.name) before the page, undone with the tap that opens it, again with its back button",
                        window: input.window, steps: tap(input.on) + open(input.off) + back(input.on) + [.settle] + tap(input.off)),
                    Row(name: "a page from launch closed by a link with \(input.name), undone afterwards",
                        launchPage: true, window: input.window, steps: link(.close, input.on) + link(input.off),
                        requests: input.launch.plain, paged: input.launch.closedWith),
                    Row(name: "\(input.name) under a page from launch, undone with the link that closes the page",
                        launchPage: true, window: input.window, steps: link(input.on) + link(.close, input.off),
                        requests: input.launch.plain, paged: input.launch.undoneWith),
                ]
            }
        }

        @Test("BA-5, BA-6, BA-7 (#3383): through a window change, a text size change or a hiding input of the shell or the tab while a page over the tabs shows, in the update that opens or closes it or just after, the tab's reservation, inset, offset, strip and banner requests are what they are without the page; nothing of the banner is drawn or requested while the page shows, under a cover or a hold, or for a slot the window does not give",
              arguments: Row.paths + Row.events)
        func BA_5_aPageOverTheTabsDoesNotChangeTheTabsStrip(_ row: Row) async throws {
            let cast = Cast(window: row.window)
            defer { cast.close() }
            try cast.start(launchPage: row.launchPage)
            for _ in 0..<100 where !cast.runs.allSatisfy(\.started) { try await cast.pause(50) }
            let (started, atTheStart) = (cast.runs.allSatisfy(\.started), cast.runs.map { $0.banner() })
            try #require(started, "the strip is reserved, and requested where no page covers it: \(atTheStart)")
            for run in cast.runs {
                let scroll = try run.scroll()
                scroll.setContentOffset(CGPoint(x: 0, y: BannerLayoutTests.extent(scroll) - scroll.bounds.height), animated: false)
            }
            try await cast.settle()
            for (plain, paged) in cast.pairs {
                let (before, beforeWithThePage) = (try plain.tab(), try paged.tab())
                try #require(before.reserved == row.window.slot && before.offset > 100 && beforeWithThePage == before,
                             "both tabs are read to their end above the strip: \(before), \(beforeWithThePage)")
            }

            for (index, step) in row.steps.enumerated() {
                try await cast.apply(step)
                switch step {
                case .settle, .wait: break
                default: continue
                }
                for (plain, paged) in cast.pairs {
                    let (without, with) = (try plain.tab(), try paged.tab())
                    #expect(with == without, "\(row.name), step \(index): the tab with the page \(with), without it \(without)")
                    if paged.stage.page {
                        let banner = paged.banner()
                        #expect(paged.hosted.element("test-page") != nil)
                        #expect(banner.strip == nil && !banner.shown && banner.covered,
                                "\(row.name), step \(index): no strip, no banner and a covered report under the page: \(banner)")
                    }
                }
            }
            // Just after the last change, before the quiet period of its touch has passed.
            try await cast.pause(60)
            for (plain, paged) in cast.pairs {
                let (without, with) = (try plain.tab(), try paged.tab())
                #expect(with == without, "\(row.name), just after the last change: the tab with the page \(with), without it \(without)")
                let (strip, stripWithout) = (paged.banner().strip, plain.banner().strip)
                #expect(strip == stripWithout, "\(row.name), just after the last change: the strip on screen \(String(describing: strip)), without the page \(String(describing: stripWithout))")
            }
            // The stable transition, and the spacing of a request that waited for it.
            try await cast.settle()
            cast.clock.advance(TwAds.spacingMs)
            try await cast.settle()
            for (plain, paged) in cast.pairs {
                let (tab, tabWithout) = (try paged.tab(), try plain.tab())
                var (banner, bannerWithout) = (paged.banner(), plain.banner())
                #expect(tab == tabWithout, "\(row.name), at the end: the tab with the page \(tab), without it \(tabWithout)")
                // What each must have reached by itself: two shells that both missed a request, or did nothing, agree too.
                if let requests = row.requests {
                    #expect(bannerWithout.requests == requests, "\(row.name), without the page: the requests: \(bannerWithout)")
                }
                if let requests = row.paged {
                    #expect(banner.requests == requests, "\(row.name), with the page from launch: the requests: \(banner)")
                    // The page's close was this shell's first request moment: the rest is compared.
                    (banner.requests, bannerWithout.requests) = ([], [])
                }
                #expect(banner == bannerWithout, "\(row.name), at the end: with the page \(banner), without it \(bannerWithout)")
            }
            for run in cast.runs {
                let name = "\(row.name), \(run.pages ? "with" : "without") the page, the banner \(run.loads ? "loads" : "still loading")"
                let at = run.moment()
                let (tab, banner) = (try run.tab(), run.banner())
                try #require(!at.page && at.covers.isEmpty && at.holds.isEmpty, "\(name): the case ends with the tabs showing and the banner free: \(at)")
                // The fixture's windows say what BA-7 gives: checked against the menu on screen.
                let menu = try run.menuBlock()
                let fits = BottomArea.fits(at.window.area, menuBlock: menu, banner: Window.bannerHeight(BottomArea.stripWidth(at.window.area)))
                #expect(fits == (at.slot != nil), "\(name): BA-7 with the menu on screen (\(menu)) in \(at)")
                #expect(tab.reserved == at.slot, "\(name): the strip of the last window and text size is reserved: \(tab)")
                #expect(banner.shown == (run.loads && at.slot != nil) && (banner.strip != nil) == (at.slot != nil)
                            && banner.slot == at.slot && banner.reported == at.slot && !banner.covered,
                        "\(name): the strip on screen and the banner in it when it loaded: \(banner)")
                if let slot = at.slot {
                    #expect(banner.requests.last == slot.width, "\(name): the last request is for the strip on screen: \(banner)")
                }
                run.checkLog(name)
            }
        }

        /// What keeps the banner from a request until it ends.
        enum Cause: String, CaseIterable, CustomTestStringConvertible, Sendable {
            /// In place from the launch, before any request: a page a link opened, a popup of the shell, the side menu,
            /// S02's editing, the keyboard, the privacy form, the banner's Remote Config switch, an App Open ad.
            case page, popup, sideMenu, editing, keyboard, privacyForm, configSwitch, appOpen
            /// After a banner the privacy form destroyed: the spacing of the next request, its strip reserved and reported.
            case spacing
            /// After a destroyed banner, a popup shown and closed under one finger, the spacing passing under it: the
            /// touch keeps the strip reserved under the popup, as a page over the tabs keeps it.
            case touchedPopup

            var testDescription: String { rawValue }

            /// In place from the launch.
            var first: [Step] {
                switch self {
                case .page: [.open]
                case .popup: [.popup(true)]
                case .sideMenu: [.menu(true)]
                case .editing: [.editing(true)]
                case .keyboard: [.keyboard(true)]
                case .privacyForm: [.form(true)]
                case .appOpen: [.appOpen(true)]
                case .configSwitch, .spacing, .touchedPopup: []
                }
            }

            /// Its end; nil: the spacing, which the clock ends.
            var end: Step? {
                switch self {
                case .page: .close
                case .popup, .touchedPopup: .popup(false)
                case .sideMenu: .menu(false)
                case .editing: .editing(false)
                case .keyboard: .keyboard(false)
                case .privacyForm: .form(false)
                case .configSwitch: .config(true)
                case .appOpen: .appOpen(false)
                case .spacing: nil
                }
            }

            /// The banner was requested once at the launch and destroyed since.
            var afterARequest: Bool { self == .spacing || self == .touchedPopup }
        }

        /// CODEX-3387-3. The window barely passes BA-7 at the regular text size and has no slot at the large one, and
        /// something keeps the banner from a request: a page a link opened at launch, or without any page a popup, the
        /// side menu, S02's editing, the keyboard, the privacy form, the banner's switch, an App Open ad, the spacing
        /// after a destroyed banner, or a popup under a held finger. That ends in the update in which the text size
        /// changes (the user changed it in Settings and a link brings the app back). The menu's measurement in that
        /// update is the previous text size's. Growing: the strip still fits with it, and the menu at the new size leaves
        /// no slot; no request may start from that measurement, and none starts afterwards. Shrinking: the layout
        /// measured at the new size has the slot, and its request must follow that update.
        @Test("BA-7, CODEX-3387-3: when what kept the banner from a request ends in the update in which the text size changes, the banner follows the menu measured at the new size: no request where it leaves no slot, the request where it gives one",
              arguments: Cause.allCases, [true, false])
        func BA_7_theBannerFollowsTheMenuMeasuredAtTheNewTextSize(_ cause: Cause, _ grows: Bool) async throws {
            let clock = Clock()
            let run = Run(clock: clock, loads: false, pages: true, window: .short, bannerOn: cause != .configSwitch)
            defer { run.close() }
            let name = "\(cause), the text \(grows ? "grows" : "shrinks")"
            func pause(_ ms: Int = 200) async throws {
                try await Task.sleep(for: .milliseconds(ms))
                run.layout()
                try await Task.sleep(for: .milliseconds(60))
                run.layout()
            }
            let slot = try #require(Window.short.slot)
            // The text size before the change: where it shrinks, the large one, from the launch or after the first request.
            try run.start(cause.first + (grows || cause.afterARequest ? [] : [.text(true)]))
            try await pause(400)
            var before: [Int] = []
            if cause.afterARequest {
                // The banner is requested and still loading; the privacy form destroys it, and after the form the next
                // request waits for the spacing.
                let first = run.banner()
                try #require(first.requests == [slot.width], "\(name): the first request: \(first)")
                before = [slot.width]
                if !grows {
                    run.apply(.text(true))
                    try await pause()
                }
                if cause == .touchedPopup {
                    run.apply(.down)
                    run.apply(.popup(true))
                    try await pause()
                }
                run.apply(.form(true))
                try await pause()
                run.apply(.form(false))
                try await pause()
                if cause == .touchedPopup || !grows {
                    // The spacing passes under the popup, or with no slot at the large text.
                    clock.advance(TwAds.spacingMs)
                    try await pause()
                }
            }
            let waiting = run.banner()
            let at = run.moment()
            try #require(waiting.requests == before && run.log.lastReport != nil, "\(name): nothing more is requested yet: \(waiting) in \(at)")
            if grows, cause == .page || cause.afterARequest {
                try #require(run.reservation.reserved == slot, "\(name): the tab's strip is reserved: \(waiting)")
            }
            if !grows {
                try #require(run.reservation.reserved == nil && waiting.slot == nil, "\(name): no slot at the large text: \(waiting)")
            }

            // In one update: it ends, and the text size changes.
            if let end = cause.end { run.apply(end) }
            run.apply(.text(grows))
            if cause == .spacing, grows {
                // The layout hears of the text size first; a deadline that passes before it does belongs to the layout
                // still on screen.
                try await pause(60)
                clock.advance(TwAds.spacingMs)
            }
            try await pause()
            if cause == .touchedPopup { run.apply(.up) }
            try await pause(StripReservation.quietMs + 200)
            clock.advance(TwAds.spacingMs)
            try await pause()
            let after = run.banner()
            let menu = try run.menuBlock()
            if grows {
                #expect(after.requests == before, "\(name): no request with the text grown, in a window with no slot for it: \(after)")
                #expect(run.reservation.reserved == nil && after.strip == nil && after.slot == nil && !after.shown,
                        "\(name): no strip at the large text: \(after)")
                #expect(!BottomArea.fits(Window.short.area, menuBlock: menu, banner: slot.height),
                        "the menu at the large text leaves no 360 pt viewport with the strip: \(menu)")
                // The regular text again: the layout measured for it has the slot, and the banner is requested for it.
                run.apply(.text(false))
                try await pause()
                clock.advance(TwAds.spacingMs)
                try await pause()
            } else {
                #expect(BottomArea.fits(Window.short.area, menuBlock: menu, banner: slot.height),
                        "the menu at the regular text leaves a 360 pt viewport with the strip: \(menu)")
            }
            let last = run.banner()
            #expect(last.requests == before + [slot.width], "\(name): the request follows the layout that has the slot: \(last)")
            #expect(run.reservation.reserved == slot && last.strip != nil && last.slot == slot && last.reported == slot && !last.covered,
                    "\(name): the strip is on screen and the banner has heard of it: \(last)")
            run.checkLog(name)
        }

        /// CODEX-3387-6. A width that got no fill is remembered (BA-4): the banner does not want a strip of it again.
        /// The window is wide, at the large text, with a loaded banner in its 468 pt strip, and the 361 pt width got no
        /// fill earlier. In one update the window returns to the short 393 pt one and the text to the regular size,
        /// with a page over the tabs closing in it or without any page. In that update the menu's old measurement
        /// leaves no slot, the new one gives the 361 pt slot, and the banner, hearing of that slot, does not want it:
        /// what the layout decides changes several times before it is final (the cover, the measurement, the strip to
        /// reserve three times, the banner's answer). The end must not depend on how many of those changes one update
        /// delivers: no strip and no guard stay for the width that failed, nothing is requested at it again, and the
        /// shell is where the same changes made one at a time, each in a settled update, leave it.
        @Test("BA-4, BA-5, CODEX-3387-6: a window that returns, in the update that changes the menu's height, to a width that got no fill ends with no strip, no guard and no request at that width, as it does when the changes come one at a time",
              arguments: [true, false])
        func BA_4_theStripOfAWidthThatGotNoFillDoesNotStayAfterOneUpdate(_ withPage: Bool) async throws {
            let clock = Clock()
            let narrow = try #require(Window.short.slot)
            let wide = try #require(Window.wide.largeTextSlot)
            // The first makes the changes in one update, the second one at a time.
            let runs = (0..<2).map { _ in Run(clock: clock, loads: true, pages: withPage, window: .short, noFill: [narrow.width]) }
            let (fast, slow) = (runs[0], runs[1])
            defer { runs.forEach { $0.close() } }
            func pause(_ ms: Int = 200) async throws {
                try await Task.sleep(for: .milliseconds(ms))
                runs.forEach { $0.layout() }
                try await Task.sleep(for: .milliseconds(60))
                runs.forEach { $0.layout() }
            }
            for run in runs { try run.start() }
            try await pause(400)
            for run in runs {
                let first = run.banner()
                try #require(first.requests == [narrow.width] && run.reservation.reserved == nil && !first.wanted && first.strip == nil,
                             "the request at \(narrow.width) pt got no fill and its strip went: \(first)")
            }
            // The wider window at the large text: its strip, requested after the spacing and filled.
            runs.forEach {
                $0.apply(.window(.wide))
                $0.apply(.text(true))
            }
            try await pause()
            clock.advance(TwAds.spacingMs)
            try await pause()
            if withPage {
                runs.forEach { $0.apply(.open) }
                try await pause()
            }
            for run in runs {
                let loaded = run.banner()
                try #require(loaded.requests == [narrow.width, wide.width] && run.reservation.reserved == wide && loaded.wanted
                                 && loaded.covered == withPage && loaded.shown == !withPage,
                             "the \(wide.width) pt strip is reserved with its banner loaded: \(loaded)")
            }

            // In one update.
            if withPage { fast.apply(.close) }
            fast.apply(.window(.short))
            fast.apply(.text(false))
            // One at a time.
            if withPage {
                slow.apply(.close)
                try await pause()
            }
            slow.apply(.window(.short))
            try await pause()
            slow.apply(.text(false))
            try await pause()
            clock.advance(TwAds.spacingMs)
            try await pause()

            for (name, run) in [("in one update", fast), ("one at a time", slow)] {
                let banner = run.banner()
                let menu = try run.menuBlock()
                #expect(BottomArea.fits(Window.short.area, menuBlock: menu, banner: narrow.height),
                        "\(name): the window has the \(narrow.width) pt slot with the menu on screen: \(menu)")
                #expect(run.reservation.reserved == nil && banner.strip == nil && run.guards() == 0,
                        "\(name): no strip and no guard stay for a width that got no fill: reserved \(String(describing: run.reservation.reserved)), guards \(run.guards()), \(banner)")
                #expect(banner.requests == [narrow.width, wide.width], "\(name): nothing is requested again at the width that got no fill: \(banner)")
                #expect(!banner.wanted && !banner.shown, "\(name): the banner wants no strip of that width and shows nothing: \(banner)")
                #expect(banner.slot == narrow && banner.reported == nil && !banner.covered,
                        "\(name): the banner has heard of the window's slot and of no strip: \(banner)")
                run.checkLog(name)
            }
            let (inOne, oneAtATime) = (fast.banner(), slow.banner())
            #expect(inOne == oneAtATime, "in one update \(inOne), one at a time \(oneAtATime)")
            let (tab, tabOneAtATime) = (try fast.tab(), try slow.tab())
            #expect(tab == tabOneAtATime, "the tab in one update \(tab), one at a time \(tabOneAtATime)")
        }

        /// CODEX-3387-6, under a page that stays open. The tab's 468 pt strip is reserved under the page with its banner
        /// loaded, at the large text in the wide window, and the 361 pt width got no fill earlier. In one update the
        /// window returns to the short one and the text to the regular size while the page stays. Four of the strip
        /// decision's inputs and outputs change in that update: the window, the menu's measurement, the reservation
        /// (the tab's plan has the 361 pt slot, which the banner, hearing of it, does not want) and the report to the
        /// banner, with its answer. The shell must end where the same changes one at a time leave it, under the page and
        /// after the page closes: no strip and no guard for the width that failed, and no request at it.
        @Test("BA-4, BA-5, CODEX-3387-6: under a page that stays open, a window that returns in one update to a width that got no fill changes four of the strip decision's inputs and outputs and ends where the changes one at a time end, under the page and after it closes")
        func BA_4_fourChangesInOneUpdateUnderAPageEndAsOneAtATime() async throws {
            let clock = Clock()
            let narrow = try #require(Window.short.slot)
            let wide = try #require(Window.wide.largeTextSlot)
            let runs = (0..<2).map { _ in Run(clock: clock, loads: true, pages: true, window: .short, noFill: [narrow.width]) }
            let (fast, slow) = (runs[0], runs[1])
            defer { runs.forEach { $0.close() } }
            func pause(_ ms: Int = 200) async throws {
                try await Task.sleep(for: .milliseconds(ms))
                runs.forEach { $0.layout() }
                try await Task.sleep(for: .milliseconds(60))
                runs.forEach { $0.layout() }
            }
            for run in runs { try run.start() }
            try await pause(400)
            runs.forEach {
                $0.apply(.window(.wide))
                $0.apply(.text(true))
            }
            try await pause()
            clock.advance(TwAds.spacingMs)
            try await pause()
            runs.forEach { $0.apply(.open) }
            try await pause()
            for run in runs {
                let loaded = run.banner()
                try #require(loaded.requests == [narrow.width, wide.width] && run.reservation.reserved == wide && loaded.wanted
                                 && loaded.slot == wide && loaded.reported == wide && loaded.covered && !loaded.shown,
                             "under the page the tab's \(wide.width) pt strip is reserved with its banner loaded: \(loaded)")
            }

            // In one update, the page staying.
            let before = fast.banner()
            fast.apply(.window(.short))
            fast.apply(.text(false))
            // One at a time.
            slow.apply(.window(.short))
            try await pause()
            slow.apply(.text(false))
            try await pause()
            let after = fast.banner()
            let changed = [("the window", true), ("the menu's measurement", true),
                           ("the reservation", fast.reservation.reserved != wide),
                           ("the report", after.slot != before.slot || after.reported != before.reported),
                           ("the banner's answer", after.wanted != before.wanted)]
            #expect(changed.filter(\.1).count >= 4, "four of the decision's inputs and outputs change in the update: \(changed), \(before) → \(after)")
            clock.advance(TwAds.spacingMs)
            try await pause()
            for (name, run) in [("in one update, under the page", fast), ("one at a time, under the page", slow)] {
                let banner = run.banner()
                #expect(run.reservation.reserved == nil && banner.strip == nil && run.guards() == 0,
                        "\(name): no strip and no guard: reserved \(String(describing: run.reservation.reserved)), \(banner)")
                #expect(banner.requests == [narrow.width, wide.width] && !banner.wanted && !banner.shown,
                        "\(name): no request at the width that got no fill, and the banner wants no strip: \(banner)")
                #expect(banner.slot == narrow && banner.reported == nil && banner.covered,
                        "\(name): the banner has heard of the window's slot, of no strip, and of the page: \(banner)")
            }
            #expect(fast.banner() == slow.banner(), "under the page: in one update \(fast.banner()), one at a time \(slow.banner())")
            let (tabUnder, tabUnderOneAtATime) = (try fast.tab(), try slow.tab())
            #expect(tabUnder == tabUnderOneAtATime, "the tab under the page: in one update \(tabUnder), one at a time \(tabUnderOneAtATime)")

            // The page closes in both.
            runs.forEach { $0.apply(.close) }
            try await pause(StripReservation.quietMs + 200)
            clock.advance(TwAds.spacingMs)
            try await pause()
            for (name, run) in [("in one update", fast), ("one at a time", slow)] {
                let banner = run.banner()
                #expect(run.reservation.reserved == nil && banner.strip == nil && run.guards() == 0
                            && banner.requests == [narrow.width, wide.width] && !banner.shown
                            && banner.slot == narrow && banner.reported == nil && !banner.covered,
                        "\(name), the page closed: no strip, no guard and no request at the width that got no fill: \(banner)")
                run.checkLog(name)
            }
            #expect(fast.banner() == slow.banner(), "the page closed: in one update \(fast.banner()), one at a time \(slow.banner())")
            let (tab, tabOneAtATime) = (try fast.tab(), try slow.tab())
            #expect(tab == tabOneAtATime, "the tab, the page closed: in one update \(tab), one at a time \(tabOneAtATime)")
        }

        /// The banner's creative as a UIKit view, as the SDK's banner is: each time the strip makes it and removes it.
        struct Creative: UIViewRepresentable {
            @MainActor final class Log {
                var events: [String] = []
            }

            let log: Log

            func makeCoordinator() -> Log { log }

            func makeUIView(context: Context) -> UIView {
                log.events.append("made")
                let view = UIView()
                view.backgroundColor = .red
                view.isAccessibilityElement = true
                view.accessibilityIdentifier = "test-creative"
                return view
            }

            func updateUIView(_ view: UIView, context: Context) {}

            static func dismantleUIView(_ view: UIView, coordinator: Log) { coordinator.events.append("removed") }
        }

        /// CODEX-3387-7. On a tab with a banner showing, the text size changes and the strip's width does not. The body
        /// made before the new layout's menu is measured does not know its slot: if the screen shows it, its strip has no
        /// creative, and nothing is told to the banner from it that pairs the strip with a slot. The body with the new
        /// measurement has the creative again, and the banner hears of the strip. The banner's double keeps `shown` true
        /// whatever it hears, so whether the creative is drawn is the layout's own gate; the creative is a UIKit view,
        /// made and removed with the strip's content. In the hosted window (and in `ImageRenderer`) SwiftUI replaces the
        /// body before the measurement within the same pass, before anything is drawn, so the creative may stay untouched.
        @Test("BA-7, CODEX-3387-7: through a text size change the creative is drawn only from a body with its own menu measurement and is back with the new one")
        func BA_7_theCreativeFollowsTheMeasuredMenuThroughATextSizeChange() async throws {
            struct Sized: View {
                let stage: Stage
                let host: BannerLayoutTests.Host
                var body: some View { host.environment(\.dynamicTypeSize, stage.type) }
            }
            let stage = Stage()
            let banner = BannerLayoutTests.Banner()
            let creative = Creative.Log()
            banner.content = AnyView(Creative(log: creative))
            banner.shown = true
            let reservation = StripReservation()
            let hosted = try HostedView(Sized(stage: stage, host: BannerLayoutTests.Host(model: ShellFixture.shell(), banner: banner,
                                                                                         reservation: reservation)),
                                        size: BannerLayoutTests.size)
            defer { hosted.close() }
            try await hosted.settle(300)
            try await hosted.settle(100)
            let slot = Strip(width: 361, height: BannerLayoutTests.bannerHeight)
            let before = banner.last
            try #require(reservation.reserved == slot && hosted.element("test-creative") != nil && creative.events.last == "made"
                             && before?.slot == slot.width && before?.reserved == slot.width && before?.covered == false,
                         "the strip is on screen with its creative: \(String(describing: before)), creative \(creative.events)")
            let (events, reports) = (creative.events.count, banner.placements.count)
            stage.type = PageOverTabsWindowTests.largeText
            try await hosted.settle(300)
            try await hosted.settle(100)
            // The body before the measurement is replaced before the screen shows it, or it is drawn without the
            // creative.
            let changes = Array(creative.events.dropFirst(events))
            #expect(changes.isEmpty || (changes.first == "removed" && changes.last == "made"),
                    "the creative is removed only with a body before the measurement, and made again with the measured one: \(changes)")
            #expect(banner.placements.dropFirst(reports).allSatisfy { $0.reserved == nil || $0.slot == slot.width },
                    "no report pairs the strip with another slot: \(banner.placements.dropFirst(reports).map { "\($0)" })")
            let after = banner.last
            #expect(reservation.reserved == slot && hosted.element("test-creative") != nil
                        && after?.slot == slot.width && after?.reserved == slot.width && after?.covered == false,
                    "the strip and its creative are back with the menu measured at the new size: \(String(describing: after))")
        }

        /// The menu surface's own frames (BA-5): the views of the window that span a menu's width and hold its tabs (on
        /// iOS 26, the Liquid Glass view behind them). The tabs' own frames do not give it: a tab keeps its own height
        /// inside a taller row.
        static func surfaces(_ hosted: HostedView, tabs: [ShellTab] = ShellTab.allCases) throws -> [CGRect] {
            let tabs = try BannerLayoutTests.tabFrames(hosted, tabs: tabs)
            var found: [CGRect] = []
            var queue: [UIView] = hosted.window.subviews
            while let view = queue.popLast() {
                queue += view.subviews
                let frame = view.convert(view.bounds, to: hosted.window)
                let held = tabs.filter { frame.insetBy(dx: -0.5, dy: -0.5).contains($0) }
                guard !held.isEmpty, frame.width <= ShellMetrics.menuMaxWidth + 0.5 else { continue }
                let row = held.reduce(CGRect.null) { $0.union($1) }
                guard abs(frame.width - row.width - 2 * ShellMetrics.menuInset) < 1 else { continue }
                // The glass effect stacks views of the same frame.
                guard !found.contains(where: { abs($0.minX - frame.minX) < 0.5 && abs($0.minY - frame.minY) < 0.5
                                                   && abs($0.width - frame.width) < 0.5 && abs($0.height - frame.height) < 0.5 }) else { continue }
                found.append(frame)
            }
            return found.sorted { $0.minX < $1.minX }
        }

        /// BA-5: the menu never moves. The selected tab's label is semibold, so at a large text size it can wrap onto
        /// more lines than the same label unselected; the menu's surface, and the menu block's height that BA-7 reads,
        /// must not follow the selection. Measured on the surface itself and through the page's bottom inset, which is
        /// the shell's own measurement of the block, across all seven catalogs (4-tab KR and 3-tab non-KR).
        @Test("BA-5, BA-8: the menu block is as tall whichever tab is selected, at the regular and the accessibility text sizes and in every catalog",
              arguments: ["ko-KR", "en-KR", "ja-KR", "de-KR", "es-KR", "fr-KR", "pt-KR",
                          "en-US", "ja-JP", "de-DE", "es-ES", "fr-FR", "pt-BR"])
        func BA_5_theMenuIsAsTallWhicheverTabIsSelected(_ language: String) async throws {
            let sizes: [DynamicTypeSize] = [.large, .accessibility1, .accessibility3, .accessibility5]
            for type in sizes {
                let shell = ShellFixture.shell(languages: [language])
                let visibleTabs = shell.capabilities.visibleTabs
                let hosted = try HostedView(BannerLayoutTests.Host(model: shell, banner: nil, content: { _ in BannerLayoutTests.rows() }),
                                            size: BannerLayoutTests.size, dynamicType: type)
                defer { hosted.close() }
                var surfaces: [[Double]] = []
                var blocks: [Double] = []
                for tab in visibleTabs {
                    shell.select(tab)
                    try await hosted.settle(80)
                    try await hosted.settle(40)
                    let found = try Self.surfaces(hosted, tabs: visibleTabs)
                    try #require(found.count == 1, "\(language) at \(type), \(tab.rawValue) selected: one menu surface: \(found)")
                    surfaces.append([found[0].minY, found[0].height].map(Run.tenth))
                    let inset = try BannerLayoutTests.pageScroll(hosted).adjustedContentInset.bottom
                    blocks.append(Run.tenth(inset - CGFloat(BottomArea.menuBottomOffset(bottomInset: BannerLayoutTests.insets.bottom))))
                }
                if !shell.capabilities.hasAirTab {
                    #expect(hosted.element("shell-tab-air") == nil, "\(language) at \(type): Air tab hidden outside KR")
                }
                #expect(Set(surfaces).count == 1,
                        "\(language) at \(type): the surface's top and height with each tab selected (\(visibleTabs.map(\.rawValue))): \(surfaces)")
                let surfaceBlock = (surfaces.first?[1] ?? 0) + BottomArea.menuTopPadding
                #expect(Set(blocks).count == 1 && abs((blocks.first ?? 0) - surfaceBlock) < 0.2,
                        "\(language) at \(type): the menu block the shell measured with each tab selected: \(blocks), surfaces \(surfaces)")
            }
        }
    }
}
