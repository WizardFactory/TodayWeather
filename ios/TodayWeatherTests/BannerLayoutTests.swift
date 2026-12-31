import SwiftUI
import Testing
import TWDomain
import UIKit
@testable import TodayWeather

/// The bottom area the shell owns (#3261, specs/issue-3246.md BA-1 to BA-12), laid out in a window: the page viewport,
/// the rounded four-tab menu, the non-interactive gap, the reserved banner strip at the bottom of the app and the home
/// indicator's inset, applied once. A red view of the adaptive banner's size stands in for the ad; a test double
/// (`Banner`) plays `Monetization`'s part, the strip's reservation is the shell's own unless a test holds a touch.
extension HostedShellTests {
@MainActor
struct BannerLayoutTests {
    static let size = CGSize(width: 393, height: 852)
    /// An iPhone 16's insets: a 54 pt status bar, 5 pt more top safe area, the 34 pt home indicator.
    static let insets = ShellInsets(statusBar: 54, top: 5, bottom: 34, leading: 0, trailing: 0)
    /// The adaptive banner's height for the iPhone 16's 361 pt strip.
    static let bannerHeight = 56

    /// A window the shell is laid out in: its size, insets and text size.
    struct Device: CustomTestStringConvertible, Sendable {
        let name: String
        let size: CGSize
        let insets: ShellInsets
        let dynamicType: DynamicTypeSize
        var testDescription: String { name }

        static let phone = Device(name: "iPhone 16", size: CGSize(width: 393, height: 852),
                                  insets: ShellInsets(statusBar: 54, top: 5, bottom: 34, leading: 0, trailing: 0), dynamicType: .large)
        static let small = Device(name: "iPhone SE", size: CGSize(width: 375, height: 667),
                                  insets: ShellInsets(statusBar: 20, top: 0, bottom: 0, leading: 0, trailing: 0), dynamicType: .large)
        static let landscape = Device(name: "iPhone 16 landscape, accessibility text", size: CGSize(width: 852, height: 393),
                                      insets: ShellInsets(statusBar: 0, top: 0, bottom: 21, leading: 59, trailing: 59),
                                      dynamicType: .accessibility3)
    }

    /// `Monetization`'s part: whether the banner wants a strip and shows in it, and what the shell reported.
    @MainActor @Observable final class Banner {
        var wanted = true
        var shown = false
        var covered = false
        var insets: ShellInsets
        /// The adaptive banner's height for a strip width.
        var height = BannerLayoutTests.bannerHeight
        @ObservationIgnored var placements: [(slot: Int?, reserved: Int?, covered: Bool)] = []
        /// The reserved strips reported, with their heights.
        @ObservationIgnored var reservedStrips: [Strip?] = []
        /// Runs at each report (a test reads the layout at that moment).
        @ObservationIgnored var onPlace: (Strip?) -> Void = { _ in }

        init(insets: ShellInsets = BannerLayoutTests.insets) { self.insets = insets }

        /// The ad's view (nil: a red SwiftUI box); a test of touches gives a UIKit view, as the SDK's banner is.
        @ObservationIgnored var content: AnyView?

        /// The widths the shell asked the adaptive height for.
        @ObservationIgnored var heightWidths: [Int] = []

        var shell: ShellBanner {
            let height = self.height
            return ShellBanner(wanted: wanted, shown: shown, covered: covered,
                               height: { [weak self] width in self?.heightWidths.append(width); return height },
                               place: { [weak self] slot, reserved, covered in
                                   self?.placements.append((slot?.width, reserved?.width, covered))
                                   self?.reservedStrips.append(reserved)
                                   self?.onPlace(reserved)
                               },
                               wants: { [weak self] in self?.wanted ?? false },
                               withdraw: {},
                               content: content ?? AnyView(Color.red.accessibilityElement().accessibilityIdentifier("test-banner")))
        }

        var last: (slot: Int?, reserved: Int?, covered: Bool)? { placements.last }
    }

    /// The shell with the double's banner (nil: none), as `RootView` draws it.
    struct Host: View {
        let model: ShellModel
        let banner: Banner?
        var content: ((ShellTab) -> TodayWeather.TabContent?)? = nil
        var reservation: StripReservation? = nil
        var fixedInsets = BannerLayoutTests.insets
        var region: CGRect? = nil

        var body: some View {
            ShellFrame(model: model, insets: banner?.insets ?? fixedInsets, content: content, banner: banner?.shell,
                       reservation: reservation, injectedRegion: region)
                .environment(\.locale, Locale(identifier: "ko_KR"))
                .ignoresSafeArea()
        }
    }

    static func frame(_ hosted: HostedView, _ identifier: String) throws -> CGRect {
        try #require(hosted.element(identifier), "\(identifier)").accessibilityFrame
    }

    static func tabFrames(_ hosted: HostedView, tabs: [ShellTab] = ShellTab.allCases) throws -> [CGRect] {
        try tabs.map { try frame(hosted, "shell-tab-\($0.rawValue)") }
    }

    /// The rounded menu's surface: the tabs with the surface's inset around them (the surface itself is a container
    /// inside the menu block, which accessibility does not report as an element of its own).
    static func menuSurface(_ hosted: HostedView, tabs: [ShellTab] = ShellTab.allCases) throws -> CGRect {
        try tabFrames(hosted, tabs: tabs).reduce(CGRect.null) { $0.union($1) }.insetBy(dx: -ShellMetrics.menuInset, dy: -ShellMetrics.menuInset)
    }

    /// The menu block: the surface with its top padding, across the window (derived from the tabs: the floating
    /// block's accessibility container reaches down to the window's edge over the bottom offset).
    static func menuBlock(_ hosted: HostedView, tabs: [ShellTab] = ShellTab.allCases) throws -> CGRect {
        let surface = try menuSurface(hosted, tabs: tabs)
        return CGRect(x: 0, y: surface.minY - BottomArea.menuTopPadding, width: hosted.window.bounds.width,
                      height: surface.height + BottomArea.menuTopPadding)
    }

    static func expectedMenuBottom(size: CGSize, insets: ShellInsets) -> CGFloat {
        size.height - CGFloat(BottomArea.menuBottomOffset(bottomInset: insets.bottom))
    }

    /// Waits up to 2 s for `condition`.
    static func until(_ hosted: HostedView, _ condition: () -> Bool) async throws {
        for _ in 0..<40 where !condition() { try await hosted.settle(50) }
    }

    // MARK: BA-1, BA-2, BA-10

    @Test func narrowWindowWithSideStatusStripKeepsTheMenuInside() async throws {
        let size = CGSize(width: 320, height: 1032)
        let shell = ShellFixture.shell()
        let hosted = try HostedView(ShellView(model: shell), size: size)
        defer { hosted.close() }
        try await hosted.settle()
        let menu = try Self.menuBlock(hosted)
        #expect(menu.minX >= -0.5 && menu.maxX <= size.width + 0.5)
    }

    @Test func bookPostureSplitsTabsAndPlacesBannerInTrailingPane() async throws {
        let banner = Banner(insets: ShellInsets(statusBar: 0, top: 0, bottom: 21, leading: 0, trailing: 80))
        banner.shown = true
        let host = Host(model: ShellFixture.shell(), banner: banner,
                        region: CGRect(x: 460, y: 0, width: 31, height: 669))
        let hosted = try HostedView(host, size: CGSize(width: 951, height: 669))
        defer { hosted.close() }
        try await Self.until(hosted) { banner.last?.reserved == 348 }
        #expect(banner.last?.reserved == 348)
        let ad = try Self.frame(hosted, "test-banner")
        let origin = try Self.frame(hosted, "shell-bottom-menu").minX
        #expect(abs(ad.midX - origin - 681) < 0.5)
        let tabs = try Self.tabFrames(hosted)
        #expect(tabs.prefix(2).allSatisfy { $0.maxX <= origin + 460 && $0.width >= 48 })
        #expect(tabs.suffix(2).allSatisfy { $0.minX >= origin + 491 && $0.width >= 48 })
    }

    @Test func closedAndTabletopKeepOneMenuAndOneBanner() async throws {
        for folded in [false, true] {
            let size = folded ? CGSize(width: 704, height: 933) : CGSize(width: 466, height: 678)
            let insets = ShellInsets(statusBar: folded ? 24 : 0, top: 0, bottom: folded ? 56 : 21,
                                     leading: 0, trailing: folded ? 0 : 80)
            let banner = Banner(insets: insets)
            banner.shown = true
            let region = folded ? CGRect(x: 0, y: 466.5, width: size.width, height: 0) : nil
            let host = Host(model: ShellFixture.shell(), banner: banner, region: region)
            let hosted = try HostedView(host, size: size)
            defer { hosted.close() }
            try await Self.until(hosted) { hosted.element("test-banner") != nil }
            let ad = try Self.frame(hosted, "test-banner")
            let menu = try Self.menuSurface(hosted)
            #expect(abs(menu.midX - ad.midX) < 0.5)
            #expect(abs(ad.width - (folded ? 600 : 354)) < 0.5)
            if folded { #expect(ad.minY >= 474.5 && menu.minY >= 474.5) }
        }
    }

    @Test func BA_1_theMenuTheGapTheStripAndTheInsetOnce() async throws {
        let banner = Banner()
        banner.shown = true
        let shell = ShellFixture.shell()
        let hosted = try HostedView(Host(model: shell, banner: banner), size: Self.size)
        defer { hosted.close() }
        try await hosted.settle()
        try await Self.until(hosted) { hosted.element("shell-banner-strip") != nil }
        let block = try Self.menuBlock(hosted)
        let menu = try Self.menuSurface(hosted)
        #expect(hosted.element("shell-banner-strip") != nil)
        let ad = try Self.frame(hosted, "test-banner")
        #expect(abs(block.maxY - Self.expectedMenuBottom(size: Self.size, insets: Self.insets)) < 0.5, "the menu sits 21 pt above the bottom on Face ID portrait: \(block)")
        #expect(abs(menu.maxY - (Self.size.height - 21)) < 0.5, "menu surface bottom 21 pt above bottom edge: \(menu)")
        #expect(abs(ad.width - 361) < 0.5 && abs(ad.height - CGFloat(Self.bannerHeight)) < 0.5, "BA-2: \(ad)")
        #expect(abs(ad.minX - menu.minX) < 0.5 && abs(ad.maxX - menu.maxX) < 0.5, "the banner at the menu's width: \(ad) \(menu)")
        #expect(abs(menu.minY - ad.maxY - BottomArea.gap) < 0.5, "BA-2: the 4 pt gap between the ad and the menu: \(ad) \(menu)")
        #expect(abs(menu.minX - BottomArea.margin) < 0.5 && abs(menu.maxX - (Self.size.width - BottomArea.margin)) < 0.5,
                "the rounded menu is inset 16 pt: \(menu)")
        let page = try Self.frame(hosted, "shell-page-forecast")
        #expect(abs(page.maxY - Self.size.height) < 0.5, "the page runs under the floating stack: \(page)")
        #expect(banner.last?.slot == 361 && banner.last?.reserved == 361 && banner.last?.covered == false)
        #expect(banner.reservedStrips.last == Strip(width: 361, height: Self.bannerHeight), "the strip with its adaptive height")
        for tab in try Self.tabFrames(hosted) {
            #expect(tab.width >= 48 && tab.height >= 48, "BA-8: \(tab)")
            #expect(tab.maxY <= menu.maxY + 0.5 && tab.minY >= menu.minY - 0.5)
        }
    }

    @Test func BA_10_withoutABannerTheViewportExtendsToTheMenu() async throws {
        let shell = ShellFixture.shell()
        let hosted = try HostedView(Host(model: shell, banner: nil), size: Self.size)
        defer { hosted.close() }
        try await hosted.settle()
        #expect(hosted.element("shell-banner-strip") == nil && hosted.element("shell-banner") == nil)
        let block = try Self.menuBlock(hosted)
        #expect(abs(block.maxY - Self.expectedMenuBottom(size: Self.size, insets: Self.insets)) < 0.5, "menu bottom clearance below: \(block)")
        let page = try Self.frame(hosted, "shell-page-forecast")
        #expect(abs(page.maxY - Self.size.height) < 0.5, "the page runs under the menu: \(page) \(block)")
        shell.openMenu()
        #expect(try await hosted.menuInPlace())
        let menu = try Self.frame(hosted, "shell-menu")
        #expect(abs(menu.maxY - Self.size.height) < 0.5, "the side menu covers the window: \(menu)")
    }

    // MARK: BA-3 to BA-6

    /// BA-3, BA-5, BA-4, BA-10: the strip is reserved before the load and stays inert while it loads; a fill inside it
    /// moves no tab; a failure releases it only at a stable transition (no touch down, nothing moving), and then no
    /// banner-height gap remains.
    @Test func BA_5_aFillOrAFailureInsideTheReservedStripMovesNoTab() async throws {
        let banner = Banner()
        let reservation = StripReservation()
        let shell = ShellFixture.shell()
        let hosted = try HostedView(Host(model: shell, banner: banner, reservation: reservation), size: Self.size)
        defer { hosted.close() }
        try await hosted.settle()
        try await Self.until(hosted) { hosted.element("shell-banner-strip") != nil }
        #expect(hosted.element("test-banner") == nil, "BA-3: reserved before the load, inert while it loads")
        let loading = try Self.tabFrames(hosted)
        banner.shown = true
        try await hosted.settle()
        #expect(hosted.element("test-banner") != nil)
        #expect(try Self.tabFrames(hosted) == loading, "a fill moves no tab")
        // A finger is down when the load fails: the strip stays until the lift and the quiet period after it.
        reservation.touchDown()
        banner.shown = false
        banner.wanted = false
        try await hosted.settle()
        #expect(try Self.tabFrames(hosted) == loading, "a failure under a finger moves no tab")
        #expect(hosted.element("shell-banner-strip") != nil)
        reservation.touchUp()
        try await hosted.settle(100)
        #expect(try Self.tabFrames(hosted) == loading, "not before the quiet period")
        try await Self.until(hosted) { hosted.element("shell-banner-strip") == nil }
        #expect(hosted.element("shell-banner-strip") == nil, "BA-4: released at the stable transition")
        let block = try Self.menuBlock(hosted)
        #expect(abs(block.maxY - Self.expectedMenuBottom(size: Self.size, insets: Self.insets)) < 0.5, "BA-10: no banner-height gap: \(block)")
        #expect(try Self.tabFrames(hosted) == loading, "the floating menu never moves, also when the strip goes")
        #expect(banner.last?.reserved == nil)
    }

    /// BA-10, BA-12 on a scrolling page: its bottom content inset is the floating stack (menu, inset and, while one is
    /// reserved, the banner), so scrolled to the end its last row ends just above the banner, or just above the menu
    /// without one (no banner-height gap). Released at the stable transition, the inset shrinks back to the menu.
    @Test func BA_10_thePageInsetIsTheFloatingStack() async throws {
        let banner = Banner()
        banner.shown = true
        let shell = ShellFixture.shell()
        let rows = TodayWeather.TabContent(page: AnyView(ScrollView {
            VStack(spacing: 0) {
                ForEach(0..<40, id: \.self) { i in
                    Color.gray.opacity(0.2).frame(height: 44).overlay(Text("row \(i)"))
                        .accessibilityElement(children: .combine).accessibilityIdentifier("test-row-\(i)")
                }
            }
        }))
        let hosted = try HostedView(Host(model: shell, banner: banner, content: { _ in rows }), size: Self.size)
        defer { hosted.close() }
        try await Self.until(hosted) { hosted.element("test-banner") != nil }
        func lastRowAtTheEnd() async throws -> CGRect {
            let scroll = try #require(hosted.elements().compactMap { $0 as? UIScrollView }.first { $0.bounds.height > 300 })
            let end = max(0, scroll.contentSize.height + scroll.adjustedContentInset.bottom - scroll.bounds.height)
            scroll.setContentOffset(CGPoint(x: 0, y: end), animated: false)
            try await hosted.settle()
            return try Self.frame(hosted, "test-row-39")
        }
        let ad = try Self.frame(hosted, "test-banner")
        let withBanner = try await lastRowAtTheEnd()
        #expect(withBanner.maxY <= ad.minY + 0.5 && withBanner.maxY > ad.minY - 1, "ends at the banner's top: \(withBanner) \(ad)")
        banner.shown = false
        banner.wanted = false
        try await Self.until(hosted) { hosted.element("shell-banner-strip") == nil }
        let block = try Self.menuBlock(hosted)
        let without = try await lastRowAtTheEnd()
        #expect(without.maxY <= block.minY + 0.5 && without.maxY > block.minY - 1, "ends at the menu block's top: \(without) \(block)")
    }

    /// A page of `count` rows 44 pt high, each a button counting its taps in `taps` (identifiers `test-row-<i>`).
    static func rows(_ count: Int = 60, taps: TapCount? = nil) -> TodayWeather.TabContent {
        TodayWeather.TabContent(page: AnyView(ScrollView {
            VStack(spacing: 0) {
                ForEach(0..<count, id: \.self) { i in
                    Button { taps?.rows.append(i) } label: {
                        Color.gray.opacity(0.2).frame(height: 44).overlay(Text("row \(i)"))
                    }
                    .buttonStyle(.plain)
                    .accessibilityIdentifier("test-row-\(i)")
                }
            }
        }))
    }

    @MainActor final class TapCount { var rows: [Int] = [] }

    /// The page's vertical scroll view.
    static func pageScroll(_ hosted: HostedView) throws -> UIScrollView {
        try #require(hosted.elements().compactMap { $0 as? UIScrollView }.first { $0.bounds.height > 300 })
    }

    /// How far the page's content reaches with its bottom inset (the content margin, wherever UIKit carries it).
    static func extent(_ scroll: UIScrollView) -> CGFloat {
        scroll.contentSize.height + scroll.adjustedContentInset.bottom
    }

    /// CODEX-3269-16, BA-2 on wide windows: the banner is requested at the menu's width, the window's inner width up to
    /// the menu's 600 pt, so its left and right edges are the menu's on both sides of the cap; its adaptive height is
    /// asked for that width.
    @Test(arguments: [(500.0, 468), (1024.0, 600)])
    func BA_2_theBannerKeepsTheMenusEdgesOnAnyWidth(_ width: Double, _ expected: Int) async throws {
        let insets = ShellInsets(statusBar: 24, top: 0, bottom: 20, leading: 0, trailing: 0)
        let banner = Banner(insets: insets)
        banner.shown = true
        let size = CGSize(width: width, height: 900)
        let hosted = try HostedView(Host(model: ShellFixture.shell(), banner: banner), size: size)
        defer { hosted.close() }
        try await Self.until(hosted) { hosted.element("test-banner") != nil }
        let ad = try Self.frame(hosted, "test-banner")
        let menu = try Self.menuSurface(hosted)
        #expect(abs(ad.minX - menu.minX) < 0.5 && abs(ad.maxX - menu.maxX) < 0.5, "\(width): the banner \(ad) at the menu \(menu)")
        #expect(abs(menu.width - CGFloat(expected)) < 0.5, "\(width): the menu is \(menu.width)")
        #expect(banner.last?.slot == expected && banner.last?.reserved == expected, "\(width): requested \(String(describing: banner.last))")
        #expect(!banner.heightWidths.isEmpty && banner.heightWidths.allSatisfy { $0 == expected },
                "\(width): the adaptive height for \(banner.heightWidths)")
    }

    /// The SDK's banner is a UIKit view: this one stands in for it in a test of touches.
    struct TestAdView: UIViewRepresentable {
        func makeUIView(context: Context) -> UIView {
            let view = UIView()
            view.backgroundColor = .red
            view.accessibilityIdentifier = "test-ad-view"
            return view
        }
        func updateUIView(_ view: UIView, context: Context) {}
    }

    /// CODEX-3269-17, CODEX-3269-22, BA-2: the reserved strip's area, the window's width from the strip's top down to
    /// the menu's surface (the margins beside the ad and the 4 pt gap below it), takes the touches of what scrolls under
    /// it; the ad keeps its own. Rows of the page lie under the left margin, the right margin and the gap; each point
    /// resolves (UIKit's hit test, which asks SwiftUI's own) to the strip's guard, not to a row, the page's scroll view,
    /// a tab or the ad, and no row runs. A point inside the ad resolves to the ad's view.
    @Test func BA_2_theStripAreaTakesTheTouchesOfWhatScrollsUnderIt() async throws {
        let banner = Banner()
        banner.shown = true
        banner.content = AnyView(TestAdView().accessibilityElement().accessibilityIdentifier("test-banner"))
        let taps = TapCount()
        let rows = Self.rows(taps: taps)
        let hosted = try HostedView(Host(model: ShellFixture.shell(), banner: banner, content: { _ in rows }), size: Self.size)
        defer { hosted.close() }
        try await Self.until(hosted) { hosted.element("test-banner") != nil }
        let scroll = try Self.pageScroll(hosted)
        scroll.setContentOffset(CGPoint(x: 0, y: 410), animated: false)
        try await hosted.settle()
        let ad = try Self.frame(hosted, "test-banner")
        let menu = try Self.menuSurface(hosted)
        #expect(abs(menu.minY - ad.maxY - BottomArea.gap) < 0.5)
        #expect(ad.minX > 8.5 && ad.maxX < Self.size.width - 8.5, "margins beside the ad: \(ad)")
        let points = [("left margin", CGPoint(x: ad.minX / 2, y: ad.midY)),
                      ("right margin", CGPoint(x: (ad.maxX + Self.size.width) / 2, y: ad.midY)),
                      ("gap", CGPoint(x: ad.midX, y: (ad.maxY + menu.minY) / 2))]
        for (name, point) in points {
            let under = (0..<60).compactMap { i -> String? in
                guard let row = hosted.element("test-row-\(i)"), row.accessibilityFrame.contains(point) else { return nil }
                return "test-row-\(i)"
            }
            try #require(!under.isEmpty, "\(name): a row lies under \(point)")
            let view = try #require(hosted.window.hitTest(point, with: nil), "\(name): a view at \(point)")
            let chain = Array(sequence(first: view, next: \.superview))
            #expect(chain.contains { $0.accessibilityIdentifier == "shell-banner-guard" },
                    "\(name): the strip's guard takes \(point), not \(type(of: view)) over \(under)")
            #expect(!chain.contains { $0 is UIScrollView }, "\(name): not the page's scroll view: \(chain.map { type(of: $0) })")
            #expect(!chain.contains { $0.accessibilityIdentifier == "test-ad-view" }, "\(name): not the ad")
        }
        let inAd = try #require(hosted.window.hitTest(CGPoint(x: ad.midX, y: ad.midY), with: nil))
        #expect(sequence(first: inAd, next: \.superview).contains { $0.accessibilityIdentifier == "test-ad-view" },
                "the ad keeps its touches: \(type(of: inAd))")
        #expect(taps.rows.isEmpty)
    }

    /// CODEX-3269-19, BA-5 and BA-10: after a no-fill under a finger, the page keeps its inset (the strip's height
    /// included) as long as the strip stays; at the stable moment the strip and that part of the inset go together. The
    /// vertical scroll indicator's bottom inset is the stack too.
    @Test func BA_5_theInsetFollowsTheStripNotTheFill() async throws {
        let banner = Banner()
        banner.shown = true
        let reservation = StripReservation()
        let rows = Self.rows()
        let hosted = try HostedView(Host(model: ShellFixture.shell(), banner: banner, content: { _ in rows }, reservation: reservation),
                                    size: Self.size)
        defer { hosted.close() }
        try await Self.until(hosted) { hosted.element("test-banner") != nil }
        try await hosted.settle()
        let scroll = try Self.pageScroll(hosted)
        let ad = try Self.frame(hosted, "test-banner")
        let block = try Self.menuBlock(hosted)
        let frame = scroll.convert(scroll.bounds, to: hosted.window)
        let withStrip = frame.maxY - ad.minY
        let withoutStrip = frame.maxY - block.minY
        let full = Self.extent(scroll)
        let content = scroll.contentSize.height
        #expect(abs(full - content - withStrip) < 0.5 || abs(scroll.adjustedContentInset.bottom - withStrip) < 0.5,
                "the content inset is the stack with the banner: \(full - content), \(scroll.adjustedContentInset.bottom) vs \(withStrip)")
        #expect(abs(scroll.verticalScrollIndicatorInsets.bottom - withStrip) < 0.5,
                "the vertical indicator's bottom inset is the stack: \(scroll.verticalScrollIndicatorInsets.bottom) vs \(withStrip)")
        // A no-fill while a finger is down: strip and inset stay.
        reservation.touchDown()
        banner.shown = false
        banner.wanted = false
        try await hosted.settle(StripReservation.quietMs + 100)
        #expect(hosted.element("shell-banner-strip") != nil)
        #expect(abs(Self.extent(scroll) - full) < 0.5, "the inset stays under the finger: \(Self.extent(scroll)) vs \(full)")
        reservation.touchUp()
        // Until the strip goes the inset keeps its height; then both change in the same update.
        for _ in 0..<40 {
            let strip = hosted.element("shell-banner-strip") != nil
            let inset = Self.extent(scroll) - full
            #expect(strip ? abs(inset) < 0.5 : abs(inset + (withStrip - withoutStrip)) < 0.5,
                    "strip \(strip), inset change \(inset)")
            if !strip { break }
            try await hosted.settle(25)
        }
        #expect(hosted.element("shell-banner-strip") == nil)
        #expect(abs(scroll.verticalScrollIndicatorInsets.bottom - withoutStrip) < 0.5,
                "the indicator's inset is the menu's alone: \(scroll.verticalScrollIndicatorInsets.bottom) vs \(withoutStrip)")
    }

    /// BA-6: the side menu, a popup, a sheet the shell does not draw (`covered`) and S02's editing hide the banner and
    /// release its strip; it returns once none holds.
    @Test func BA_6_whatHidesTheBannerReleasesItsStrip() async throws {
        let banner = Banner()
        banner.shown = true
        let shell = ShellFixture.shell()
        let hosted = try HostedView(Host(model: shell, banner: banner), size: Self.size)
        defer { hosted.close() }
        try await Self.until(hosted) { hosted.element("shell-banner-strip") != nil }
        let covers: [(String, () -> Void, () -> Void)] = [
            ("side menu", { shell.openMenu() }, { shell.closeMenu() }),
            ("popup", { shell.show(Popup(title: "T", lines: ["x"], buttons: [.init(text: "OK")])) }, { shell.tapPopupButton(0) }),
            ("sheet or full-screen ad", { banner.covered = true }, { banner.covered = false }),
        ]
        for (name, cover, uncover) in covers {
            cover()
            try await Self.until(hosted) { hosted.element("shell-banner-strip") == nil }
            #expect(hosted.element("shell-banner-strip") == nil, "\(name) releases the strip")
            #expect(banner.last?.covered == true, "\(name) is reported as covering")
            uncover()
            try await Self.until(hosted) { hosted.element("shell-banner-strip") != nil }
            #expect(hosted.element("shell-banner-strip") != nil, "the strip returns after the \(name)")
        }
    }
    // MARK: BA-11: the keyboard in Saved Places

    /// The software keyboard's top in `window`, from its notifications, while `body` runs.
    @MainActor final class KeyboardTop {
        private(set) var top: CGFloat?
        private weak var window: UIWindow?
        nonisolated(unsafe) private var observers: [NSObjectProtocol] = []

        init(_ window: UIWindow) {
            self.window = window
            let center = NotificationCenter.default
            observers = [
                center.addObserver(forName: UIResponder.keyboardWillChangeFrameNotification, object: nil, queue: .main) { [weak self] note in
                    let end = (note.userInfo?[UIResponder.keyboardFrameEndUserInfoKey] as? NSValue)?.cgRectValue
                    MainActor.assumeIsolated { self?.changed(end) }
                },
                center.addObserver(forName: UIResponder.keyboardWillHideNotification, object: nil, queue: .main) { [weak self] _ in
                    MainActor.assumeIsolated { self?.changed(nil) }
                },
            ]
        }

        private func changed(_ end: CGRect?) {
            guard let window, let end, end.height > 0 else { top = nil; return }
            let frame = window.convert(end, from: window.screen.coordinateSpace)
            top = frame.minY < window.bounds.maxY ? frame.minY : nil
        }

        deinit { observers.forEach(NotificationCenter.default.removeObserver) }
    }

    /// The page viewport of Saved Places: its list's scroll view, as laid out in the window.
    static func placesViewport(_ hosted: HostedView) throws -> CGRect {
        let scrolls: [UIScrollView] = hosted.elements().compactMap { $0 as? UIScrollView }
        let frames: [CGRect] = scrolls.map { $0.convert($0.bounds, to: hosted.window) }
        let onScreen: [CGRect] = frames.filter { frame in frame.height > 100 && abs(frame.minX) < 1 }
        let list: CGRect? = onScreen.max { a, b in a.height < b.height }
        return try #require(list, "the Saved Places list")
    }

    /// The first `UITextField` under `view`.
    static func textField(in view: UIView) -> UITextField? {
        if let field = view as? UITextField { return field }
        for sub in view.subviews { if let field = textField(in: sub) { return field } }
        return nil
    }

    /// BA-11 through the real search field (CODEX-3269-8): focusing it raises the software keyboard, which hides the
    /// banner and releases its strip; typing a query lists results; the page ends at the keyboard's top, with the field
    /// and, scrolled to the end, the last result above the keyboard. Closing the keyboard while the search goes on (the
    /// query kept, not saved-place editing) brings the strip back at a stable transition, as on Android
    /// (BottomAreaDeviceTest). Saved-place editing (편집) keeps it hidden with no banner-height gap; 확인 brings it back.
    @Test func BA_11_theKeyboardInSavedPlacesSearch() async throws {
        let query = "부산"
        let search = TestPlaceSearch([query: (0..<5).map { Prediction(fullText: "\(query) 장소 \($0)", firstMatch: 0) }])
        let f = try PlacesFixture(places: [.currentPositionPlaceholder, PlacesFixture.seoul, PlacesFixture.busan, PlacesFixture.london],
                                  search: search)
        f.shell.select(.search)
        let banner = Banner()
        banner.shown = true
        let places = f.places, weather = f.weather
        let hosted = try HostedView(Host(model: f.shell, banner: banner, content: { tab in
            tab == .search ? places.content(tab) : weather.content(tab)
        }), size: Self.size)
        defer { hosted.close() }
        hosted.window.makeKey()
        let keyboard = KeyboardTop(hosted.window)
        #expect(await HostedShellTests.AirLiveTests.wait(5) { places.visits == 1 })
        await f.settle()
        try await Self.until(hosted) { hosted.element("shell-banner-strip") != nil }
        #expect(hosted.element("shell-banner-strip") != nil)

        // Focus the search field: the software keyboard comes up.
        let field = try #require(Self.textField(in: hosted.window), "the search field")
        #expect(field.becomeFirstResponder())
        for _ in 0..<100 where keyboard.top == nil { try await hosted.settle(50) }
        let keyboardTop = try #require(keyboard.top, "the software keyboard (a connected hardware keyboard shows none)")
        try await Self.until(hosted) { hosted.element("shell-banner-strip") == nil }
        #expect(places.searching && hosted.element("shell-banner-strip") == nil, "the keyboard hides the banner and releases its strip")
        #expect(banner.last?.covered == true)

        // Type the query: results under the field, the page ends at the keyboard's top.
        field.insertText(query)
        try #require(await HostedShellTests.AirLiveTests.wait(5) { hosted.element("places-prediction-4") != nil }, "the results")
        try await hosted.settle()
        let page = try Self.placesViewport(hosted)
        // The page ends at the keyboard's top: what it lists scrolls into view above it (checked below; the page frame itself is
        // checked against a keyboard in BA_11_onlyTheKeyboardOverThisWindowCounts).
        let input = try Self.frame(hosted, "places-input")
        #expect(input.minY >= 0 && input.maxY <= keyboardTop, "the field above the keyboard: \(input)")
        _ = BottomAreaFitTests.scrollToEnd(hosted, page: page)
        try await hosted.settle()
        let results = hosted.elements().compactMap { element -> (String, CGRect)? in
            guard let id = HostedView.identifier(element),
                  id.hasPrefix("places-prediction-") || id.hasPrefix("places-town-") || id == "places-google-divider" else { return nil }
            return (id, element.accessibilityFrame)
        }
        let last = try #require(results.max { $0.1.maxY < $1.1.maxY }, "a last result")
        #expect(last.1.maxY <= keyboardTop + 0.5 && last.1.minY >= page.minY, "the last result \(last.0) \(last.1) above the keyboard \(keyboardTop)")
        let lastPrediction = try Self.frame(hosted, "places-prediction-4")
        #expect(lastPrediction.maxY <= keyboardTop + 0.5, "the last prediction above the keyboard: \(lastPrediction)")

        // Close the keyboard while the search goes on (BA-11, not editing): the strip returns at the stable moment.
        #expect(field.resignFirstResponder())
        for _ in 0..<100 where keyboard.top != nil { try await hosted.settle(50) }
        try await Self.until(hosted) { hosted.element("shell-banner-strip") != nil }
        #expect(places.searching && !places.query.word.isEmpty, "the search goes on")
        #expect(hosted.element("shell-banner-strip") != nil, "the keyboard closed, still searching: the strip returns")
        #expect(banner.last?.covered == false)
        places.modeTapped()
        try await hosted.settle()
        #expect(!places.searching && hosted.element("shell-banner-strip") != nil, "the search ended, the strip stays")

        // Saved-place editing hides it, with no banner-height gap; 확인 brings it back.
        places.modeTapped()
        #expect(places.editing)
        try await Self.until(hosted) { hosted.element("shell-banner-strip") == nil }
        #expect(hosted.element("shell-banner-strip") == nil, "editing hides the banner")
        let block = try Self.menuBlock(hosted)
        #expect(abs(block.maxY - Self.expectedMenuBottom(size: Self.size, insets: Self.insets)) < 0.5, "no banner-height gap while editing: \(block)")
        places.modeTapped()
        try await Self.until(hosted) { hosted.element("shell-banner-strip") != nil }
        #expect(hosted.element("shell-banner-strip") != nil, "editing ended: the strip returns")
    }

    /// CODEX-3269-2: only the keyboard of this window's screen, where it overlaps this window, counts. A notification of
    /// another screen's keyboard (its object) changes nothing, also a hide; a window the keyboard does not reach keeps
    /// its whole viewport.
    @Test func BA_11_onlyTheKeyboardOverThisWindowCounts() async throws {
        let banner = Banner()
        banner.shown = true
        let hosted = try HostedView(Host(model: ShellFixture.shell(), banner: banner), size: Self.size)
        defer { hosted.close() }
        // A second window at the top of the screen, which a keyboard at the bottom does not reach.
        let other = try HostedView(Host(model: ShellFixture.shell(), banner: nil), size: CGSize(width: 393, height: 500))
        defer { other.close() }
        try await Self.until(hosted) { hosted.element("shell-banner-strip") != nil }
        try await other.settle()
        let otherPage = try Self.frame(other, "shell-page-forecast")
        let screen = hosted.window.screen
        let keyboard: CGFloat = 336
        let end = NSValue(cgRect: hosted.window.convert(CGRect(x: 0, y: Self.size.height - keyboard, width: Self.size.width, height: keyboard),
                                                        to: screen.coordinateSpace))
        // Another screen's keyboard: nothing changes.
        NotificationCenter.default.post(name: UIResponder.keyboardWillChangeFrameNotification, object: NSObject(),
                                        userInfo: [UIResponder.keyboardFrameEndUserInfoKey: end])
        try await hosted.settle(StripReservation.quietMs + 200)
        #expect(hosted.element("shell-banner-strip") != nil, "another screen's keyboard does not hide this window's banner")
        // A notification whose object is another screen (a distinct screen identity, as an external display's keyboard
        // has): nothing changes either.
        let probe = try #require(Self.probe(in: hosted.window), "the shell's window probe")
        let otherScreen = NSObject()
        let foreign = ShellWindowProbe.ProbeView.Source.screen(ObjectIdentifier(otherScreen))
        probe.keyboardMoved(to: end.cgRectValue, source: foreign)
        try await hosted.settle(StripReservation.quietMs + 200)
        #expect(hosted.element("shell-banner-strip") != nil, "another screen's keyboard (its screen identity) changes nothing")
        // This screen's keyboard: the window it overlaps hides the banner; the other keeps its viewport.
        NotificationCenter.default.post(name: UIResponder.keyboardWillChangeFrameNotification, object: screen,
                                        userInfo: [UIResponder.keyboardFrameEndUserInfoKey: end])
        try await Self.until(hosted) { hosted.element("shell-banner-strip") == nil }
        #expect(hosted.element("shell-banner-strip") == nil)
        #expect(abs(try Self.frame(hosted, "shell-page-forecast").maxY - (Self.size.height - keyboard)) < 0.5)
        try await other.settle()
        #expect(try Self.frame(other, "shell-page-forecast") == otherPage, "the window the keyboard does not reach keeps its viewport")
        // Another screen's hide changes nothing; this screen's brings the strip back.
        NotificationCenter.default.post(name: UIResponder.keyboardWillHideNotification, object: NSObject())
        try await hosted.settle(StripReservation.quietMs + 200)
        #expect(hosted.element("shell-banner-strip") == nil, "another screen's hide does not close this window's keyboard")
        probe.keyboardMoved(to: nil, source: foreign)
        try await hosted.settle(StripReservation.quietMs + 200)
        #expect(hosted.element("shell-banner-strip") == nil, "another screen's hide (its screen identity) changes nothing")
        withExtendedLifetime(otherScreen) {}
        NotificationCenter.default.post(name: UIResponder.keyboardWillHideNotification, object: screen)
        try await Self.until(hosted) { hosted.element("shell-banner-strip") != nil }
        #expect(hosted.element("shell-banner-strip") != nil)
    }

    /// The shell's window probe under `view`.
    static func probe(in view: UIView) -> ShellWindowProbe.ProbeView? {
        if let probe = view as? ShellWindowProbe.ProbeView { return probe }
        for sub in view.subviews { if let probe = probe(in: sub) { return probe } }
        return nil
    }

    // MARK: CODEX-3269-1: pointer scrolling

    /// A trackpad or mouse-wheel scroll has no touch: its scroll events (the window's `ScrollWatcher`) and a scroll view
    /// still moving hold the strip, so a no-fill during it moves no tab; the strip goes at the quiet moment after it.
    @Test func BA_5_aPointerScrollHoldsTheStrip() async throws {
        let banner = Banner()
        banner.shown = true
        let reservation = StripReservation()
        let hosted = try HostedView(Host(model: ShellFixture.shell(), banner: banner, reservation: reservation), size: Self.size)
        defer { hosted.close() }
        try await Self.until(hosted) { hosted.element("shell-banner-strip") != nil }
        let watcher = try #require(hosted.window.gestureRecognizers?.compactMap { $0 as? ShellWindowProbe.ScrollWatcher }.first,
                                   "the window's scroll-event watcher")
        #expect(watcher.allowedScrollTypesMask == .all && watcher.allowedTouchTypes.isEmpty, "scroll events only, no touches")
        let frames = try Self.tabFrames(hosted)
        // A scroll step (as the recognizer's action reports it), then a no-fill.
        watcher.scrollEvent()
        banner.shown = false
        banner.wanted = false
        try await hosted.settle(100)
        let during = try Self.tabFrames(hosted)
        #expect(hosted.element("shell-banner-strip") != nil && during == frames, "held during the scroll")
        try await Self.until(hosted) { hosted.element("shell-banner-strip") == nil }
        #expect(hosted.element("shell-banner-strip") == nil, "released at the quiet moment after it")
        // A scroll view still moving when the strip would change (a pointer scroll's deceleration) holds it too.
        banner.wanted = true
        try await Self.until(hosted) { hosted.element("shell-banner-strip") != nil }
        var moving = true
        reservation.scrolling = { moving }
        let reserved = try Self.tabFrames(hosted)
        banner.wanted = false
        try await hosted.settle(StripReservation.quietMs + 200)
        let heldFrames = try Self.tabFrames(hosted)
        #expect(hosted.element("shell-banner-strip") != nil && heldFrames == reserved, "held while it moves")
        moving = false
        try await Self.until(hosted) { hosted.element("shell-banner-strip") == nil }
        #expect(hosted.element("shell-banner-strip") == nil)
    }

    // MARK: CODEX-3269-4: the request follows the laid-out strip

    /// The banner hears of a reserved strip only once it is laid out: at each report of a strip, the strip is on screen
    /// (the floating menu in its one place).
    @Test func BA_3_aStripIsReportedOnlyOnceLaidOut() async throws {
        let banner = Banner()
        // Not wanted yet: the window is laid out first, then the banner asks for its strip.
        let shell = ShellFixture.shell()
        var hosted: HostedView?
        var checks: [Bool] = []
        banner.onPlace = { reserved in
            guard reserved != nil, let hosted else { return }
            let block = (try? Self.menuBlock(hosted))
            let menuBottom = Self.expectedMenuBottom(size: Self.size, insets: Self.insets)
            checks.append(hosted.element("shell-banner-strip") != nil && abs((block?.maxY ?? 0) - menuBottom) < 0.5)
        }
        banner.wanted = false
        hosted = try HostedView(Host(model: shell, banner: banner), size: Self.size)
        try await hosted?.settle()
        #expect(hosted?.element("shell-banner-strip") == nil)
        banner.wanted = true
        defer { hosted?.close() }
        try await Self.until(try #require(hosted)) { banner.last?.reserved != nil }
        #expect(!checks.isEmpty && checks.allSatisfy { $0 }, "the strip on screen at every report: \(checks)")
        #expect(banner.placements.first { $0.reserved != nil } != nil)
    }

    /// The same with the app's `Monetization` and an adapter that loads inside `create`: when the SDK request starts,
    /// the strip is on screen (the floating menu in its one place).
    @Test func BA_3_theRequestStartsWithTheStripOnScreen() async throws {
        let analytics = UsageAnalytics(sdk: PrivacyRowsTests.Sdk(), records: PrivacyRowsTests.Records(), trafficType: "development",
                                       region: "KR")
        let adapter = CheckingBanner()
        let monetization = Monetization(analytics: analytics, settings: AppOpenWiringTests.settings, openURL: { _ in },
                                        platform: { AppOpenWiringTests.ReadyPlatform() }, bannerAdapter: { adapter })
        monetization.configSource = {
            BannerSwitchSmokeTests.FixedConfig(["tw_banner_enabled": "true", "tw_banner_delay_seconds": "0",
                                                "tw_app_banner_enabled": "true"])
        }
        monetization.bannerHeight = { _ in Self.bannerHeight }
        let shell = ShellFixture.shell()
        monetization.attach(shell)
        let window = UUID()
        monetization.bannerWindowAppeared(window)
        let hosted = try HostedView(MonetizedHost(monetization: monetization, window: window, shell: shell), size: Self.size)
        defer { hosted.close() }
        adapter.check = {
            let block = (try? Self.menuBlock(hosted))
            let menuBottom = Self.expectedMenuBottom(size: Self.size, insets: Self.insets)
            return hosted.element("shell-banner-strip") != nil && abs((block?.maxY ?? 0) - menuBottom) < 0.5
        }
        monetization.uiStarted()
        try await Self.until(hosted) { monetization.bannerShown }
        #expect(adapter.checks == [true], "one request, with the strip on screen: \(adapter.checks)")
        #expect(monetization.bannerShown)
    }

    /// An adapter that loads inside `create` and records what `check` says at that moment.
    @MainActor final class CheckingBanner: BannerAdapter {
        var check: () -> Bool = { false }
        private(set) var checks: [Bool] = []
        func create(width: Int, onLoaded: @escaping @MainActor () -> Void,
                    onFailed: @escaping @MainActor (BannerLoadFailure) -> Void) {
            checks.append(check())
            onLoaded()
        }
        func destroy() {}
    }

    /// The shell with the app's `Monetization`, as `RootView` draws it for a window.
    struct MonetizedHost: View {
        let monetization: Monetization
        let window: UUID
        let shell: ShellModel

        var body: some View {
            ShellFrame(model: shell, insets: BannerLayoutTests.insets, banner: monetization.shellBanner(for: window))
                .environment(\.locale, Locale(identifier: "ko_KR"))
                .ignoresSafeArea()
        }
    }

    // MARK: CODEX-3269-5, -6

    /// A sheet or full-screen ad over the app hides the banner in the same call, before any layout update.
    @Test func BA_6_anAppCoverHidesTheBannerAtOnce() async throws {
        let analytics = UsageAnalytics(sdk: PrivacyRowsTests.Sdk(), records: PrivacyRowsTests.Records(), trafficType: "development",
                                       region: "KR")
        let adapter = CheckingBanner()
        adapter.check = { true }
        let monetization = Monetization(analytics: analytics, settings: AppOpenWiringTests.settings, openURL: { _ in },
                                        platform: { AppOpenWiringTests.ReadyPlatform() }, bannerAdapter: { adapter })
        monetization.configSource = {
            BannerSwitchSmokeTests.FixedConfig(["tw_banner_enabled": "true", "tw_banner_delay_seconds": "0",
                                                "tw_app_banner_enabled": "true"])
        }
        monetization.bannerHeight = { _ in Self.bannerHeight }
        let shell = ShellFixture.shell()
        monetization.attach(shell)
        let window = UUID()
        monetization.bannerWindowAppeared(window)
        let hosted = try HostedView(MonetizedHost(monetization: monetization, window: window, shell: shell), size: Self.size)
        defer { hosted.close() }
        monetization.uiStarted()
        try await Self.until(hosted) { monetization.bannerShown }
        #expect(monetization.bannerShown)
        monetization.coverBanner(true)
        #expect(!monetization.bannerShown, "hidden in the cover's own call")
        monetization.coverBanner(false)
        #expect(monetization.bannerShown, "back when it ends")
    }

    /// A new adaptive height at the same width (an orientation change) is a new strip: the layout reports it with its
    /// height and lays it out at that height.
    @Test func BA_9_aNewAdaptiveHeightIsANewStrip() async throws {
        let banner = Banner()
        banner.shown = true
        let reservation = StripReservation()
        let hosted = try HostedView(Host(model: ShellFixture.shell(), banner: banner, reservation: reservation), size: Self.size)
        defer { hosted.close() }
        try await Self.until(hosted) { banner.reservedStrips.last == Strip(width: 361, height: Self.bannerHeight) }
        banner.height = 90
        try await Self.until(hosted) { banner.reservedStrips.last == Strip(width: 361, height: 90) }
        #expect(banner.reservedStrips.last == Strip(width: 361, height: 90),
                "\(banner.reservedStrips) reserved \(String(describing: reservation.reserved)) \(banner.placements)")
        try await hosted.settle()
        let ad = try Self.frame(hosted, "test-banner")
        #expect(abs(ad.height - 90) < 0.5, "laid out at the new height: \(ad)")
    }

    // MARK: CODEX-3269-9: BA-7 with the measured menu

    /// The same window and banner keep the strip at the default text size and omit it at an accessibility size, where
    /// the measured menu has grown (BA-7 reads the menu as laid out). Korean at accessibility1 shows the short labels
    /// (#3395), a line taller than the default menu.
    @Test func BA_7_theMeasuredMenuDecides() async throws {
        func menuHeight(_ type: DynamicTypeSize) async throws -> CGFloat {
            let hosted = try HostedView(Host(model: ShellFixture.shell(), banner: nil), size: Self.size, dynamicType: type)
            defer { hosted.close() }
            try await hosted.settle()
            return try Self.menuBlock(hosted).height
        }
        let regular = try await menuHeight(.large)
        let large = try await menuHeight(.accessibility1)
        #expect(large > regular + 8, "the menu grows: \(regular) → \(large)")
        // One point more than the default needs for a 360 pt viewport with the strip.
        let height = Self.insets.statusBar + Self.insets.top + regular + BottomArea.stripHeight(banner: Self.bannerHeight)
            + CGFloat(BottomArea.menuBottomOffset(bottomInset: Self.insets.bottom)) + BottomArea.minViewport + 1
        let size = CGSize(width: Self.size.width, height: height.rounded(.up))
        for (type, fits) in [(DynamicTypeSize.large, true), (.accessibility1, false)] {
            let banner = Banner()
            banner.shown = true
            let hosted = try HostedView(Host(model: ShellFixture.shell(), banner: banner), size: size, dynamicType: type)
            defer { hosted.close() }
            try await Self.until(hosted) { (hosted.element("shell-banner-strip") != nil) == fits && !banner.placements.isEmpty }
            try await hosted.settle()
            #expect((hosted.element("shell-banner-strip") != nil) == fits, "\(type) in \(size): strip \(fits)")
            #expect((banner.last?.slot != nil) == fits, "\(type): the slot \(String(describing: banner.last))")
        }
    }


    // MARK: BA-7, BA-9: rotation

    /// BA-7, BA-9: a rotation to landscape leaves no 360 pt viewport for a banner, so it is omitted (no slot) and the
    /// strip released; back in portrait the slot is the portrait width again. The tabs stay inside the window.
    @Test func BA_9_rotationReevaluatesTheStrip() async throws {
        let banner = Banner()
        banner.shown = true
        let shell = ShellFixture.shell()
        let reservation = StripReservation()
        let hosted = try HostedView(Host(model: shell, banner: banner, reservation: reservation), size: Self.size)
        defer { hosted.close() }
        try await Self.until(hosted) { hosted.element("shell-banner-strip") != nil }
        #expect(banner.last?.slot == 361)
        let landscape = Device.landscape
        hosted.window.frame = CGRect(origin: .zero, size: landscape.size)
        banner.insets = landscape.insets
        try await Self.until(hosted) { hosted.element("shell-banner-strip") == nil && banner.last?.reserved == nil }
        #expect(hosted.element("shell-banner-strip") == nil, "BA-7: omitted in landscape")
        #expect(banner.last?.slot == nil && banner.last?.reserved == nil,
                "reserved \(String(describing: reservation.reserved)) stable \(reservation.stable) scrolling \(ShellWindowProbe.ProbeView.scrolling(hosted.window)) \(banner.placements.suffix(4))")
        for tab in try Self.tabFrames(hosted) {
            #expect(tab.minX >= landscape.insets.leading - 0.5 && tab.maxX <= landscape.size.width - landscape.insets.trailing + 0.5)
            #expect(tab.maxY <= landscape.size.height - landscape.insets.bottom + 0.5, "\(tab)")
        }
        hosted.window.frame = CGRect(origin: .zero, size: Self.size)
        banner.insets = Self.insets
        try await Self.until(hosted) { hosted.element("shell-banner-strip") != nil }
        #expect(banner.last?.slot == 361 && banner.last?.reserved == 361, "the portrait strip again")
    }

    // MARK: BA-8: VoiceOver

    /// BA-8: the four destinations in today's order with their names, identifiers and button trait; the selected trait
    /// on the selected one only, following a tab change.
    @Test func BA_8_voiceOverReadsTheSelectedTab() async throws {
        let shell = ShellFixture.shell()
        let hosted = try HostedView(Host(model: shell, banner: Banner()), size: Self.size)
        defer { hosted.close() }
        try await hosted.settle()
        let catalog = Catalog(code: shell.locale.catalog)
        for selected in ShellTab.allCases {
            try hosted.tap("shell-tab-\(selected.rawValue)")
            try await hosted.settle()
            #expect(shell.selected == selected)
            var previous: CGFloat = -1
            for tab in ShellTab.allCases {
                let element = try #require(hosted.element("shell-tab-\(tab.rawValue)"))
                #expect(element.accessibilityTraits.contains(.button), "\(tab)")
                #expect(element.accessibilityTraits.contains(.selected) == (tab == selected), "\(selected): \(tab)")
                #expect(element.accessibilityLabel?.contains(catalog(tab.textKey)) == true, "\(tab): \(element.accessibilityLabel ?? "")")
                #expect(element.accessibilityFrame.minX > previous, "today's order")
                previous = element.accessibilityFrame.minX
            }
        }
        // The floating, translucent surface takes no touch of its own: each tab's centre resolves to that tab (what a
        // finger and UI automation reach), not to the surface or the page under it.
        for tab in ShellTab.allCases {
            let frame = try Self.frame(hosted, "shell-tab-\(tab.rawValue)")
            let center = CGPoint(x: frame.midX, y: frame.midY)
            let hit = BottomAreaFitTests.accessibilityHit(at: center, in: hosted.window)
            #expect(hit.ids.first == "shell-tab-\(tab.rawValue)", "\(tab) at \(center): \(hit.ids) \(String(describing: hit.element))")
        }
    }
}
}
