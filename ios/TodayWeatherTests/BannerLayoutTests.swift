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
        @ObservationIgnored var placements: [(slot: Int?, reserved: Int?, covered: Bool)] = []

        init(insets: ShellInsets = BannerLayoutTests.insets) { self.insets = insets }

        var shell: ShellBanner {
            ShellBanner(wanted: wanted, shown: shown, covered: covered, height: { _ in BannerLayoutTests.bannerHeight },
                        place: { [weak self] slot, reserved, covered in self?.placements.append((slot, reserved, covered)) },
                        content: AnyView(Color.red.accessibilityElement().accessibilityIdentifier("test-banner")))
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

        var body: some View {
            ShellFrame(model: model, insets: banner?.insets ?? fixedInsets, content: content, banner: banner?.shell,
                       reservation: reservation)
                .environment(\.locale, Locale(identifier: "ko_KR"))
                .ignoresSafeArea()
        }
    }

    static func frame(_ hosted: HostedView, _ identifier: String) throws -> CGRect {
        try #require(hosted.element(identifier), "\(identifier)").accessibilityFrame
    }

    static func tabFrames(_ hosted: HostedView) throws -> [CGRect] {
        try ShellTab.allCases.map { try frame(hosted, "shell-tab-\($0.rawValue)") }
    }

    /// The rounded menu's surface: the tabs with the surface's inset around them (the surface itself is a container
    /// inside the menu block, which accessibility does not report as an element of its own).
    static func menuSurface(_ hosted: HostedView) throws -> CGRect {
        try tabFrames(hosted).reduce(CGRect.null) { $0.union($1) }.insetBy(dx: -ShellMetrics.menuInset, dy: -ShellMetrics.menuInset)
    }

    /// Waits up to 2 s for `condition`.
    static func until(_ hosted: HostedView, _ condition: () -> Bool) async throws {
        for _ in 0..<40 where !condition() { try await hosted.settle(50) }
    }

    // MARK: BA-1, BA-2, BA-10

    @Test func BA_1_theMenuTheGapTheStripAndTheInsetOnce() async throws {
        let banner = Banner()
        banner.shown = true
        let shell = ShellFixture.shell()
        let hosted = try HostedView(Host(model: shell, banner: banner), size: Self.size)
        defer { hosted.close() }
        try await hosted.settle()
        try await Self.until(hosted) { hosted.element("shell-banner-strip") != nil }
        let block = try Self.frame(hosted, "shell-bottom-menu")
        let menu = try Self.menuSurface(hosted)
        let strip = try Self.frame(hosted, "shell-banner-strip")
        let ad = try Self.frame(hosted, "test-banner")
        #expect(abs(block.maxY - strip.minY) < 0.5, "the strip follows the menu block: \(block) \(strip)")
        #expect(abs(ad.maxY + BottomArea.stripBottom - (Self.size.height - Self.insets.bottom)) < 0.5, "the strip's 8 pt, then the inset once: \(ad) \(strip)")
        #expect(abs(ad.width - 361) < 0.5 && abs(ad.height - CGFloat(Self.bannerHeight)) < 0.5, "BA-2: \(ad)")
        #expect(abs(ad.midX - Self.size.width / 2) < 0.5)
        #expect(abs(ad.minY - menu.maxY - BottomArea.gap) < 0.5, "BA-2: the 16 pt gap between the menu and the ad: \(menu) \(ad)")
        #expect(abs(menu.minX - BottomArea.margin) < 0.5 && abs(menu.maxX - (Self.size.width - BottomArea.margin)) < 0.5,
                "the rounded menu is inset 16 pt: \(menu)")
        let page = try Self.frame(hosted, "shell-page-forecast")
        #expect(abs(page.maxY - block.minY) < 0.5, "the page viewport ends at the bottom area: \(page)")
        #expect(banner.last?.slot == 361 && banner.last?.reserved == 361 && banner.last?.covered == false)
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
        let block = try Self.frame(hosted, "shell-bottom-menu")
        #expect(abs(block.maxY - (Self.size.height - Self.insets.bottom)) < 0.5, "only the home indicator's inset below: \(block)")
        let page = try Self.frame(hosted, "shell-page-forecast")
        #expect(abs(page.maxY - block.minY) < 0.5, "\(page) \(block)")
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
        let block = try Self.frame(hosted, "shell-bottom-menu")
        #expect(abs(block.maxY - (Self.size.height - Self.insets.bottom)) < 0.5, "BA-10: no banner-height gap: \(block)")
        let released = try Self.tabFrames(hosted)
        let drop = BottomArea.stripHeight(banner: Self.bannerHeight)
        for (before, after) in zip(loading, released) {
            #expect(abs(after.minY - before.minY - drop) < 0.5, "the menu moves down by the strip once: \(before) → \(after)")
        }
        #expect(banner.last?.reserved == nil)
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

    /// BA-11: with the keyboard up (Saved Places search) the banner is hidden, its strip released and the page ends at
    /// the keyboard's top, so the list's last row scrolls into view above it; closed, the strip returns. While editing
    /// goes on the banner stays hidden with no banner-height gap; its end brings the strip back.
    @Test func BA_11_theKeyboardInSavedPlaces() async throws {
        let f = try PlacesFixture(places: [.currentPositionPlaceholder, PlacesFixture.seoul, PlacesFixture.busan, PlacesFixture.london])
        f.shell.select(.search)
        let banner = Banner()
        banner.shown = true
        let places = f.places, weather = f.weather
        let hosted = try HostedView(Host(model: f.shell, banner: banner, content: { tab in
            tab == .search ? places.content(tab) : weather.content(tab)
        }), size: Self.size)
        defer { hosted.close() }
        #expect(await HostedShellTests.AirLiveTests.wait(5) { places.visits == 1 })
        await f.settle()
        try await Self.until(hosted) { hosted.element("shell-banner-strip") != nil && hosted.element("places-row-3") != nil }
        let open = try Self.frame(hosted, "shell-page-search")
        // The software keyboard: 336 pt from the window's bottom, over the home indicator.
        let keyboard: CGFloat = 336
        let screen = hosted.window.screen.coordinateSpace
        let end = hosted.window.convert(CGRect(x: 0, y: Self.size.height - keyboard, width: Self.size.width, height: keyboard), to: screen)
        NotificationCenter.default.post(name: UIResponder.keyboardWillChangeFrameNotification, object: nil,
                                        userInfo: [UIResponder.keyboardFrameEndUserInfoKey: NSValue(cgRect: end)])
        try await Self.until(hosted) { hosted.element("shell-banner-strip") == nil }
        #expect(hosted.element("shell-banner-strip") == nil, "the keyboard hides the banner and releases its strip")
        #expect(banner.last?.covered == true)
        try await hosted.settle()
        let page = try Self.frame(hosted, "shell-page-search")
        #expect(abs(page.maxY - (Self.size.height - keyboard)) < 0.5, "the page ends at the keyboard's top: \(page)")
        // The list's last row scrolls into view above the keyboard.
        let scroll = try #require(hosted.elements().compactMap { $0 as? UIScrollView }.first { candidate in
            candidate.convert(candidate.bounds, to: hosted.window).height > 100
        })
        let bottom = max(0, scroll.contentSize.height - scroll.bounds.height)
        scroll.setContentOffset(CGPoint(x: 0, y: bottom), animated: false)
        try await hosted.settle()
        let last = try Self.frame(hosted, "places-row-3")
        #expect(last.maxY <= Self.size.height - keyboard + 0.5 && last.minY >= open.minY, "the last row above the keyboard: \(last)")
        NotificationCenter.default.post(name: UIResponder.keyboardWillHideNotification, object: nil)
        try await Self.until(hosted) { hosted.element("shell-banner-strip") != nil }
        #expect(hosted.element("shell-banner-strip") != nil, "closed: the strip returns")
        #expect(abs(try Self.frame(hosted, "shell-page-search").maxY - open.maxY) < 0.5)
        // Editing still on: hidden, no banner-height gap.
        places.modeTapped()
        #expect(places.editing)
        try await Self.until(hosted) { hosted.element("shell-banner-strip") == nil }
        #expect(hosted.element("shell-banner-strip") == nil, "editing hides the banner")
        let block = try Self.frame(hosted, "shell-bottom-menu")
        #expect(abs(block.maxY - (Self.size.height - Self.insets.bottom)) < 0.5, "no banner-height gap while editing: \(block)")
        places.modeTapped()
        #expect(!places.editing)
        try await Self.until(hosted) { hosted.element("shell-banner-strip") != nil }
        #expect(hosted.element("shell-banner-strip") != nil, "editing ended: the strip returns")
    }

    // MARK: BA-7, BA-9: rotation

    /// BA-7, BA-9: a rotation to landscape leaves no 360 pt viewport for a banner, so it is omitted (no slot) and the
    /// strip released; back in portrait the slot is the portrait width again. The tabs stay inside the window.
    @Test func BA_9_rotationReevaluatesTheStrip() async throws {
        let banner = Banner()
        banner.shown = true
        let shell = ShellFixture.shell()
        let hosted = try HostedView(Host(model: shell, banner: banner), size: Self.size)
        defer { hosted.close() }
        try await Self.until(hosted) { hosted.element("shell-banner-strip") != nil }
        #expect(banner.last?.slot == 361)
        let landscape = Device.landscape
        hosted.window.frame = CGRect(origin: .zero, size: landscape.size)
        banner.insets = landscape.insets
        try await Self.until(hosted) { hosted.element("shell-banner-strip") == nil }
        #expect(hosted.element("shell-banner-strip") == nil, "BA-7: omitted in landscape")
        #expect(banner.last?.slot == nil && banner.last?.reserved == nil)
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
    }
}
}
