import SwiftUI
import Testing
import TWDomain
import UIKit
@testable import TodayWeather

/// BA-12 (#3261, specs/issue-3246.md): on Hourly, Daily, Air and Saved Places scrolled to the end, the page viewport ends
/// at the top of the bottom area, and each tab's known last row, chart and last action
/// lie entirely above it, the chart with its labels too; a tap at the action's centre
/// resolves to that action, and activating what is at that point
/// runs exactly its own handler (not a tab's or the banner's). With a loaded banner, a late fill and a no-fill arriving
/// while the page is scrolled to its end, and without a banner; on an iPhone 16, an iPhone SE, and an iPhone 16 in
/// landscape at an accessibility text size. The pages are the app's, over the captured Seoul, Busan and London answers
/// (`PlacesFixture`), with tracking denied so the weather pages end with the tracking notice (`tracking-open-settings`).
extension HostedShellTests {
@MainActor
struct BottomAreaFitTests {
    typealias Device = BannerLayoutTests.Device

    /// `loaded`: the banner shows from the start. `lateFill`: the strip is reserved and empty, the fill arrives while
    /// the page is at its end. `noFill`: the same, but the load fails and the strip is released. `none`: no banner.
    enum BannerState: String, CaseIterable, Sendable { case loaded, lateFill, noFill, none }

    /// What each tab must end with (CODEX-3269-7): the last row, the last action and the chart: the hourly chart's last
    /// row (`chart-expander`, under its time and value labels), the daily chart (`forecast-chart`) and the air chart's
    /// card (`air-chart`).
    struct End {
        let page: String
        let lastRow: String
        let action: String
        /// The chart's element whose bottom is the chart's last labels (nil: none).
        let chart: String?
    }

    static let ends: [ShellTab: End] = [
        .forecast: End(page: "forecast-header", lastRow: "tracking-notice-text", action: "tracking-open-settings", chart: "chart-expander"),
        .dailyforecast: End(page: "forecast-header", lastRow: "tracking-notice-text", action: "tracking-open-settings", chart: "forecast-chart"),
        .air: End(page: "air-header", lastRow: "tracking-notice-text", action: "tracking-open-settings", chart: "air-chart"),
        .search: End(page: "places-name-3", lastRow: "places-row-3", action: "places-name-3", chart: nil),
    ]

    /// The page elements BottomAreaCaptureTests waits for.
    static let targets: [ShellTab: String] = ends.mapValues(\.page)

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

    /// The accessibility element at `point` (window coordinates), as the accessibility hit test resolves the point
    /// among SwiftUI's elements, and the identifiers from it up through its containers (the test process's automation
    /// mode; test code only).
    static func accessibilityHit(at point: CGPoint, in window: UIWindow) -> (element: NSObject?, ids: [String]) {
        typealias HitTest = @convention(c) (AnyObject, Selector, CGPoint, UIEvent?) -> AnyObject?
        for name in ["_accessibilityHitTest:withEvent:", "accessibilityHitTest:withEvent:"] {
            let selector = NSSelectorFromString(name)
            guard window.responds(to: selector) else { continue }
            let hitTest = unsafeBitCast(window.method(for: selector), to: HitTest.self)
            let hit = hitTest(window, selector, point, nil) as? NSObject
            var element = hit
            var ids: [String] = []
            for _ in 0..<40 {
                guard let current = element else { break }
                if let id = HostedView.identifier(current), !id.isEmpty, ids.last != id { ids.append(id) }
                let container = current.responds(to: NSSelectorFromString("accessibilityContainer"))
                    ? current.value(forKey: "accessibilityContainer") as? NSObject : nil
                element = container ?? (current as? UIView)?.superview
            }
            return (hit, ids)
        }
        return (nil, [])
    }

    /// The chart's frame: every element answering to `id` in the page, taken together.
    static func chartFrame(_ id: String, in hosted: HostedView, page: CGRect) -> CGRect? {
        let frames = hosted.elements().filter { HostedView.identifier($0) == id }.map(\.accessibilityFrame)
            .filter { !$0.isEmpty && $0.intersects(page) }
        return frames.isEmpty ? nil : frames.reduce(CGRect.null) { $0.union($1) }
    }

    /// Scrolls the page down until the chart shows, then so that its bottom edge meets the bottom area's top (or the
    /// page's end); its frame then, or nil when the page holds none.
    static func alignChart(_ id: String, hosted: HostedView, page: CGRect, top: CGFloat, scroll: UIScrollView) async throws -> CGRect? {
        let end = max(0, scroll.contentSize.height + scroll.adjustedContentInset.bottom - scroll.bounds.height)
        var y: CGFloat = 0
        while true {
            scroll.setContentOffset(CGPoint(x: 0, y: y), animated: false)
            try await hosted.settle(150)
            if var chart = chartFrame(id, in: hosted, page: page) {
                // The chart's elements come as it scrolls in (on a page running under the floating stack, a part of it
                // first): align again until its whole frame meets the top of the stack, or the page ends.
                for _ in 0..<4 {
                    let target = min(end, max(0, scroll.contentOffset.y + chart.maxY - top))
                    if abs(target - scroll.contentOffset.y) < 0.5 { break }
                    scroll.setContentOffset(CGPoint(x: 0, y: target), animated: false)
                    try await hosted.settle()
                    guard let next = chartFrame(id, in: hosted, page: page) else { return nil }
                    chart = next
                }
                return chart
            }
            if y >= end { return nil }
            y = min(end, y + scroll.bounds.height * 0.6)
        }
    }

    /// Scrolls every scroll view of the page so its content ends at its bottom edge.
    static func scrollToEnd(_ hosted: HostedView, page: CGRect) -> [UIScrollView] {
        let scrolls = hosted.elements().compactMap { $0 as? UIScrollView }.filter { scroll in
            let frame = scroll.convert(scroll.bounds, to: hosted.window)
            return frame.height > 100 && page.intersects(frame) && scroll.contentSize.height > 0
        }
        for scroll in scrolls {
            let end = max(0, scroll.contentSize.height + scroll.adjustedContentInset.bottom - scroll.bounds.height)
            scroll.setContentOffset(CGPoint(x: scroll.contentOffset.x, y: end), animated: false)
        }
        return scrolls
    }

    @Test(arguments: [Device.phone, .small, .landscape], BannerState.allCases)
    func BA_12_theLastActionOfEveryTabEndsAboveTheBottomArea(_ device: Device, _ state: BannerState) async throws {
        let f = try PlacesFixture(places: [.currentPositionPlaceholder, PlacesFixture.seoul, PlacesFixture.busan, PlacesFixture.london])
        f.shell.trackingStatus = .denied
        let banner: BannerLayoutTests.Banner? = state == .none ? nil : BannerLayoutTests.Banner(insets: device.insets)
        banner?.shown = state == .loaded
        let places = f.places, weather = f.weather
        let host = BannerLayoutTests.Host(model: f.shell, banner: banner, content: { tab in
            tab == .search ? places.content(tab) : weather.content(tab)
        }, fixedInsets: device.insets)
        let hosted = try HostedView(host, size: device.size, dynamicType: device.dynamicType)
        defer { hosted.close() }
        let fits = device.name != Device.landscape.name
        // The selected place's weather, as the app's launch loads it.
        weather.handle(.launch)
        await f.settle()
        var report: [String] = []
        // Saved Places last: opening its last place changes the selected place.
        for tab in [ShellTab.forecast, .dailyforecast, .air, .search] {
            let name = "\(device.name) \(state) \(tab.rawValue)"
            let end = try #require(Self.ends[tab])
            let visits = places.visits
            try hosted.tap("shell-tab-\(tab.rawValue)")
            try #require(await HostedShellTests.AirLiveTests.wait(5) { f.shell.selected == tab && hosted.element(end.page) != nil },
                         "\(name): the page")
            if tab == .search {
                // The tab opens its visit on the observed change, after the rows already show: wait for it, so `settle`
                // awaits this visit's weather loads (each row grows as its weather arrives) and not the previous visit.
                try #require(await HostedShellTests.AirLiveTests.wait(5) { places.visits > visits }, "\(name): the visit")
            }
            await f.settle()
            try await hosted.settle()
            if state != .none && fits {
                #expect(hosted.element("shell-banner-strip") != nil, "\(name): the reserved strip")
            } else {
                #expect(hosted.element("shell-banner-strip") == nil, "\(name): no strip, no banner-height gap")
            }
            // The top of the floating stack: the banner's strip (the adaptive height of the double) over the menu block.
            func stackTop() throws -> CGFloat {
                let block = try BannerLayoutTests.menuBlock(hosted)
                return hosted.element("shell-banner-strip") != nil ? block.minY - CGFloat(BannerLayoutTests.bannerHeight) : block.minY
            }
            var page = try BannerLayoutTests.frame(hosted, "shell-page-\(tab.rawValue)")
            var top = try stackTop()
            #expect(abs(page.maxY - device.size.height) < 0.5, "\(name): the page runs under the floating stack \(page)")

            // Scrolled to the end: the last row and the last action, both known, entirely above the bottom area.
            // The page holds its whole content, longer than the viewport (the weather has loaded), so its end is a real end.
            if tab != .search {
                for _ in 0..<100 {
                    let long = hosted.elements().compactMap { $0 as? UIScrollView }.contains { scroll in
                        scroll.convert(scroll.bounds, to: hosted.window).intersects(page) && scroll.contentSize.height > scroll.bounds.height + 100
                    }
                    if long { break }
                    try await hosted.settle(50)
                }
            }
            // The chart, labels included, ends above the bottom area when scrolled to meet it.
            // The page's own (vertical) scroll view: the longest one, not a chart's horizontal one inside it.
            if let chartID = end.chart,
               let scroll = Self.scrollToEnd(hosted, page: page).max(by: { $0.contentSize.height < $1.contentSize.height }) {
                let shown = try await Self.alignChart(chartID, hosted: hosted, page: page, top: top, scroll: scroll)
                report.append("\(name): \(chartID) \(String(describing: shown)) in \(scroll.convert(scroll.bounds, to: hosted.window)) "
                              + "content \(scroll.contentSize) offset \(scroll.contentOffset)")
                if let shown {
                    #expect(shown.maxY <= top + 0.5 && shown.maxY > page.minY + ShellMetrics.headerHeight,
                            "\(name): \(chartID) \(shown) above \(top)")
                } else {
                    Issue.record("\(name): \(chartID) not found")
                }
            }
            let scrolls = Self.scrollToEnd(hosted, page: page)
            #expect(!scrolls.isEmpty, "\(name): the page scrolls")
            // BA-10 (CODEX-3269-19): the page's nested horizontal scroll views (the charts) take none of the stack's
            // bottom inset, for their content or their indicators.
            let horizontals = hosted.elements().compactMap { $0 as? UIScrollView }.filter { scroll in
                sequence(first: scroll as UIView, next: { $0.superview }).dropFirst().contains { $0 is UIScrollView }
            }
            if tab == .forecast || tab == .air { #expect(!horizontals.isEmpty, "\(name): a horizontal chart") }
            for scroll in horizontals {
                #expect(scroll.adjustedContentInset.bottom < 0.5 && scroll.contentInset.bottom < 0.5
                            && scroll.verticalScrollIndicatorInsets.bottom < 0.5 && scroll.horizontalScrollIndicatorInsets.bottom < 0.5
                            && scroll.contentSize.height <= scroll.bounds.height + 0.5,
                        "\(name): a nested scroll view's insets \(scroll.adjustedContentInset) \(scroll.horizontalScrollIndicatorInsets) content \(scroll.contentSize) bounds \(scroll.bounds.size)")
            }
            try await hosted.settle()
            func checkEnd(_ moment: String) throws -> CGRect {
                let row = try BannerLayoutTests.frame(hosted, end.lastRow)
                let action = try BannerLayoutTests.frame(hosted, end.action)
                report.append("\(name) \(moment): \(end.lastRow) \(row) \(end.action) \(action) bottom area top \(top)")
                for (id, frame) in [(end.lastRow, row), (end.action, action)] {
                    #expect(frame.maxY <= top + 0.5 && frame.minY >= page.minY - 0.5, "\(name) \(moment): \(id) \(frame) above \(top)")
                }
                return action
            }
            var action = try checkEnd("at the end")
            if tab != .search {
                // The weather pages are longer than the viewport: their last action sits just above the bottom area.
                let row = try BannerLayoutTests.frame(hosted, end.action)
                #expect(row.maxY > top - 80, "\(name): \(end.action) \(row) ends the page just above \(top)")
            }
            // A late fill or a no-fill arriving now (BA-5, BA-10).
            switch state {
            case .lateFill:
                banner?.shown = true
                try await hosted.settle()
                if fits { #expect(hosted.element("test-banner") != nil, "\(name): the late fill shows") }
                let after = try checkEnd("after the late fill")
                #expect(after == action, "\(name): the late fill moved the last action \(action) → \(after)")
            case .noFill:
                banner?.wanted = false
                try await BannerLayoutTests.until(hosted) { hosted.element("shell-banner-strip") == nil }
                #expect(hosted.element("shell-banner-strip") == nil, "\(name): the no-fill released the strip")
                page = try BannerLayoutTests.frame(hosted, "shell-page-\(tab.rawValue)")
                top = try stackTop()
                let blockBottom = try BannerLayoutTests.menuBlock(hosted).maxY
                #expect(abs(blockBottom - BannerLayoutTests.expectedMenuBottom(size: device.size, insets: device.insets)) < 0.5, "\(name): the menu stays")
                _ = try checkEnd("after the no-fill")
                _ = Self.scrollToEnd(hosted, page: page)
                try await hosted.settle()
                action = try checkEnd("after the no-fill, at the new end")
            default: break
            }

            // A tap at the action's centre: the touch goes to the shell's hosting view, not the banner's view, and the
            // point resolves to the action itself, never to the bottom area.
            let center = CGPoint(x: action.midX, y: action.midY)
            let view = try #require(hosted.window.hitTest(center, with: nil), "\(name): a view at \(center)")
            #expect(view.isDescendant(of: hosted.host.view) && !Self.inBanner(view), "\(name): the touch goes to \(type(of: view))")
            let hit = Self.accessibilityHit(at: center, in: hosted.window)
            report.append("\(name): hit \(hit.ids.prefix(3))")
            #expect(hit.ids.first == end.action, "\(name): the point of \(end.action) hits \(hit.ids)")
            #expect(!hit.ids.contains { id in Self.bottomArea.contains { id.hasPrefix($0) } }, "\(name): \(hit.ids) is in the bottom area")

            // What is at that point runs exactly its own handler.
            let selected = f.shell.selected, popups = f.shell.popups.count, index = f.state.placeIndex
            var opened: [URL] = []
            var menuRows: [MenuRow] = []
            let previousRow = f.shell.onMenuRow
            weather.openURL = { opened.append($0) }
            f.shell.onMenuRow = { menuRows.append($0) }
            #expect(hit.element?.accessibilityActivate() == true, "\(name): \(end.action) handles the activation")
            report.append("\(name): activated; opened \(opened); rows \(menuRows); place \(index) → \(f.state.placeIndex)")
            switch tab {
            case .search:
                #expect(f.state.placeIndex == 3, "\(name): London's row opens London")
                #expect(menuRows.isEmpty && opened.isEmpty && f.shell.popups.count == popups)
            default:
                #expect(menuRows == [.trackingPermission], "\(name): 설정 열기 opens the tracking settings: \(menuRows)")
                #expect(opened.isEmpty && f.shell.popups.count == popups && f.shell.selected == selected
                        && f.state.placeIndex == index, "\(name): nothing else ran")
            }
            f.shell.onMenuRow = previousRow
            weather.openURL = { HandOff.open($0) }
            while !f.shell.popups.isEmpty { f.shell.tapPopupButton(0) }
            if f.shell.selected != selected { f.shell.select(selected) }
            // The next tab starts with the banner as the state begins.
            banner?.wanted = true
            banner?.shown = state == .loaded
            try await hosted.settle()
        }
        print("BOTTOM-AREA-FIT\n" + report.joined(separator: "\n"))
    }
}
}
