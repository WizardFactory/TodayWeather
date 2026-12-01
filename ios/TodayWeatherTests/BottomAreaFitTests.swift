import SwiftUI
import Testing
import TWDomain
import UIKit
@testable import TodayWeather

/// BA-12 (#3261, specs/issue-3246.md): on Saved Places, Hourly, Daily and Air scrolled to the end, the page viewport ends
/// at the top of the bottom area, the last row and the last actionable item lie entirely above it, and activating that
/// item runs its own action (not a tab's or the banner's). With a loaded banner, after a no-fill (the strip released)
/// and without a banner; on an iPhone 16, an iPhone SE, and an iPhone 16 in landscape at an accessibility text size.
/// The pages are the app's, over the captured Seoul, Busan and London answers (`PlacesFixture`).
extension HostedShellTests {
@MainActor
struct BottomAreaFitTests {
    typealias Device = BannerLayoutTests.Device

    enum BannerState: String, CaseIterable, Sendable { case loaded, noFill, none }

    static let targets: [ShellTab: String] = [.search: "places-name-3", .forecast: "forecast-header",
                                              .dailyforecast: "forecast-header", .air: "air-header"]
    static let prefixes: [ShellTab: String] = [.search: "places-", .forecast: "forecast-", .dailyforecast: "forecast-",
                                               .air: "air-"]

    /// The identifiers of the bottom area's elements: the tabs, the menu, the strip and the banner.
    static let bottomArea = ["shell-tab-", "shell-bottom-menu", "shell-banner", "admob-banner", "test-banner"]

    /// Whether `view` is the banner's view or inside it.
    static func inBanner(_ view: UIView) -> Bool {
        var current: UIView? = view
        while let v = current {
            if ["admob-banner", "shell-banner"].contains(v.accessibilityIdentifier ?? "") || String(describing: type(of: v)).contains("BannerView") {
                return true
            }
            current = v.superview
        }
        return false
    }

    /// The identifiers from the accessibility element at `point` (window coordinates) up through its containers, as the
    /// accessibility hit test resolves the point among SwiftUI's elements (the test process's automation mode; test code
    /// only).
    static func accessibilityChain(at point: CGPoint, in window: UIWindow) -> [String] {
        typealias HitTest = @convention(c) (AnyObject, Selector, CGPoint, UIEvent?) -> AnyObject?
        for name in ["_accessibilityHitTest:withEvent:", "accessibilityHitTest:withEvent:"] {
            let selector = NSSelectorFromString(name)
            guard window.responds(to: selector) else { continue }
            let hitTest = unsafeBitCast(window.method(for: selector), to: HitTest.self)
            var element = hitTest(window, selector, point, nil) as? NSObject
            var ids: [String] = []
            for _ in 0..<40 {
                guard let current = element else { break }
                if let id = HostedView.identifier(current), !id.isEmpty, ids.last != id { ids.append(id) }
                element = (current.responds(to: NSSelectorFromString("accessibilityContainer")) ? current.value(forKey: "accessibilityContainer") as? NSObject : nil) ?? (current as? UIView)?.superview
            }
            return ids
        }
        return []
    }

    @Test(arguments: [Device.phone, .small, .landscape], BannerState.allCases)
    func BA_12_theLastActionOfEveryTabEndsAboveTheBottomArea(_ device: Device, _ state: BannerState) async throws {
        let f = try PlacesFixture(places: [.currentPositionPlaceholder, PlacesFixture.seoul, PlacesFixture.busan, PlacesFixture.london])
        let banner: BannerLayoutTests.Banner? = state == .none ? nil : BannerLayoutTests.Banner(insets: device.insets)
        banner?.shown = state == .loaded
        banner?.wanted = state == .loaded
        let places = f.places, weather = f.weather
        let host = BannerLayoutTests.Host(model: f.shell, banner: banner, content: { tab in
            tab == .search ? places.content(tab) : weather.content(tab)
        }, fixedInsets: device.insets)
        let hosted = try HostedView(host, size: device.size, dynamicType: device.dynamicType)
        defer { hosted.close() }
        var report: [String] = []
        for tab in [ShellTab.search, .forecast, .dailyforecast, .air] {
            let name = "\(device.name) \(state) \(tab.rawValue)"
            try hosted.tap("shell-tab-\(tab.rawValue)")
            let target = try #require(Self.targets[tab])
            try #require(await HostedShellTests.AirLiveTests.wait(5) { f.shell.selected == tab && hosted.element(target) != nil },
                         "\(name): the page")
            await f.settle()
            try await hosted.settle()
            if state == .loaded && device.name != Device.landscape.name {
                #expect(hosted.element("shell-banner-strip") != nil, "\(name): the loaded banner's strip")
            } else {
                #expect(hosted.element("shell-banner-strip") == nil, "\(name): no strip, no banner-height gap")
            }
            let top = try BannerLayoutTests.frame(hosted, "shell-bottom-menu").minY
            let page = try BannerLayoutTests.frame(hosted, "shell-page-\(tab.rawValue)")
            #expect(abs(page.maxY - top) < 0.5, "\(name): the viewport ends at the bottom area \(page) \(top)")
            // Every scroll view of the page ends above the bottom area and is scrolled to its end.
            let scrolls = hosted.elements().compactMap { $0 as? UIScrollView }.filter { scroll in
                let frame = scroll.convert(scroll.bounds, to: hosted.window)
                return frame.height > 100 && page.intersects(frame) && scroll.contentSize.height > 0
            }
            #expect(!scrolls.isEmpty, "\(name): the page scrolls")
            for scroll in scrolls {
                let frame = scroll.convert(scroll.bounds, to: hosted.window)
                #expect(frame.maxY <= top + 0.5, "\(name): a scroll view under the bottom area \(frame)")
                let end = max(0, scroll.contentSize.height + scroll.adjustedContentInset.bottom - scroll.bounds.height)
                scroll.setContentOffset(CGPoint(x: scroll.contentOffset.x, y: end), animated: false)
            }
            try await hosted.settle()
            // The last actionable item of the page: a button or a link of its own, visible in the viewport.
            let prefix = try #require(Self.prefixes[tab])
            let actions = hosted.elements().compactMap { element -> (NSObject, String, CGRect)? in
                guard let id = HostedView.identifier(element), id.hasPrefix(prefix),
                      element.accessibilityTraits.contains(.button) || element.accessibilityTraits.contains(.link) else { return nil }
                let frame = element.accessibilityFrame
                guard frame.height > 0, frame.intersects(page) else { return nil }
                return (element, id, frame)
            }
            let last = try #require(actions.max { $0.2.maxY < $1.2.maxY }, "\(name): an action at the page's end")
            report.append("\(name): last action \(last.1) \(last.2) bottom area top \(top)")
            #expect(last.2.maxY <= top + 0.5, "\(name): \(last.1) \(last.2) reaches under the bottom area at \(top)")
            #expect(last.2.minY >= page.minY - 0.5, "\(name): \(last.1) \(last.2) visible")
            for area in ["shell-bottom-menu", "shell-banner-strip"] {
                if let frame = hosted.element(area)?.accessibilityFrame {
                    #expect(!frame.insetBy(dx: 0, dy: 0.5).intersects(last.2), "\(name): \(last.1) under \(area)")
                }
            }
            // A tap at the item's centre reaches the item: the window's hit test (the view the touch goes to) is the
            // shell's hosting view, not the banner's view, and the accessibility hit test, which resolves that point
            // among SwiftUI's elements, finds the item or an element inside it, never a tab, the menu, the strip or the
            // banner.
            let center = CGPoint(x: last.2.midX, y: last.2.midY)
            let view = try #require(hosted.window.hitTest(center, with: nil), "\(name): a view at \(center)")
            #expect(view.isDescendant(of: hosted.host.view) && !Self.inBanner(view), "\(name): the touch goes to \(type(of: view))")
            let chain = Self.accessibilityChain(at: center, in: hosted.window)
            report.append("\(name): hit \(chain.prefix(3))")
            #expect(chain.first?.hasPrefix(prefix) == true, "\(name): the point of \(last.1) hits \(chain)")
            #expect(!chain.contains { id in Self.bottomArea.contains { id.hasPrefix($0) } }, "\(name): \(chain) is in the bottom area")
            // Its own handler runs, observed by its effect: the place opens (Saved Places), the link's URL goes to the
            // page's opener (recorded, not opened), the air row's popup or units page.
            let line = actions.filter { abs($0.2.maxY - last.2.maxY) < 1 }
            let selected = f.shell.selected, popups = f.shell.popups.count
            var opened: [URL] = []
            var menuRows: [MenuRow] = []
            let previousRow = f.shell.onMenuRow
            weather.openURL = { opened.append($0) }
            f.shell.onMenuRow = { menuRows.append($0) }
            let handled = line.first { $0.0.accessibilityActivate() }
            report.append("\(name): activated \(handled?.1 ?? "none") of \(line.map(\.1)); opened \(opened); rows \(menuRows)")
            #expect(handled != nil, "\(name): \(line.map(\.1)) handle the activation")
            switch tab {
            case .search:
                let index = Int(handled?.1.split(separator: "-").last ?? "")
                #expect(index != nil && f.state.placeIndex == index, "\(name): the place of \(handled?.1 ?? "-") opens")
            case .forecast, .dailyforecast:
                if handled?.0.accessibilityTraits.contains(.link) == true {
                    #expect(opened.count == 1 && [Attribution.darkSky.url, Attribution.visualCrossing.url].contains(opened.first?.absoluteString ?? ""),
                            "\(name): the provider's page goes to the opener: \(opened)")
                } else {
                    #expect(f.shell.popups.count > popups || !menuRows.isEmpty || !opened.isEmpty, "\(name): its action ran")
                }
                #expect(f.shell.selected == selected, "\(name): no tab took the activation")
            default:
                #expect(f.shell.popups.count > popups || menuRows == [.units], "\(name): the row's popup or units page")
                #expect(f.shell.selected == selected, "\(name): no tab took the activation")
            }
            f.shell.onMenuRow = previousRow
            weather.openURL = { HandOff.open($0) }
            while !f.shell.popups.isEmpty { f.shell.tapPopupButton(0) }
            if f.shell.selected != selected { f.shell.select(selected) }
            try await hosted.settle()
        }
        print("BOTTOM-AREA-FIT\n" + report.joined(separator: "\n"))
    }
}
}
