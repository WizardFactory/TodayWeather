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
            // Its own action runs: a link would leave the app (the system browser), so only its target is checked. Of the
            // elements ending on that line (a row and its name), the one that handles activations is the action.
            let line = actions.filter { abs($0.2.maxY - last.2.maxY) < 1 && !$0.0.accessibilityTraits.contains(.link) }
            if !line.isEmpty {
                let selected = f.shell.selected
                let handled = line.first { $0.0.accessibilityActivate() }
                report.append("\(name): activated \(handled?.1 ?? "none") of \(line.map(\.1))")
                // Air's information rows answer a tap only (`AirRows`' tap gesture has no accessibility action), so
                // their activation is not observable here; their place above the bottom area is checked above.
                if tab != .air { #expect(handled != nil, "\(name): \(line.map(\.1)) handle the activation") }
                #expect(f.shell.selected == selected || tab == .search, "\(name): no tab took the activation")
                while !f.shell.popups.isEmpty { f.shell.tapPopupButton(0) }
                if f.shell.selected != selected { f.shell.select(selected) }
                try await hosted.settle()
            }
        }
        print("BOTTOM-AREA-FIT\n" + report.joined(separator: "\n"))
    }
}
}
